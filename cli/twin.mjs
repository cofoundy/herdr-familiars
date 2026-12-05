// One process per session: before a wake, find who already runs it. A terminal whose program resumes this session
// (`--resume <id>` anywhere in its command, as the bus or a person may start it), one labelled hire.session=<id>, or
// a Claude whose session file says it is this session; outside Herdr, a live pid with this session. Ported from
// cofoundy-toolkit sesiones.py (sesion_viva, pid_de_sesion_vivo, terminal_de_sesion, huerfanos; orch#237).
import fs from "node:fs";
import path from "node:path";
import * as H from "./herdr.mjs";
import * as RD from "./ready.mjs";

/** Does this terminal (an `hc get`) belong to the session? → "live" (a process runs it), "shell" (its Claude ended
 * and the shell stayed: the place to wake it again) or null. */
export function holds(g, session) {
  if (!g || (g.state && g.state !== "live") || !session) return null;
  const fg = g.foreground?.argv ?? [];
  const label = g.labels?.["hire.session"] === session;
  const inArgv = RD.sessionInArgv(fg) === session || RD.sessionInArgv(g.argv ?? []) === session;
  const byPid = RD.isClaude(fg) && RD.sessionOfPid(g.foreground?.pid) === session;
  if (byPid || (RD.sessionInArgv(fg) === session)) return "live"; // the foreground process itself runs the session
  if (!label && !inArgv) return null;
  if (RD.isClaude(fg) || RD.isStartingShell(fg)) return "live"; // its Claude, or the shell about to start it
  return "shell";
}

/** Who runs this session now. → { terminal, live } for a Herdr terminal, { pid } outside Herdr, or null. */
export function twinOf(sys, session, { except } = {}) {
  const ls = H.hcLs(sys) ?? {};
  let shell = null;
  for (const [addr, row] of Object.entries(ls)) {
    if (addr === except || (row.state && row.state !== "live")) continue;
    const g = H.hcGet(sys, addr);
    if (g?.labels?.["hire.daemon"]) continue;
    const h = holds(g, session);
    if (h === "live") return { terminal: addr, live: true };
    if (h === "shell" && !shell) shell = { terminal: addr, live: false };
  }
  const pid = outside(sys, session);
  if (pid) return { pid };
  return shell;
}

/** A Claude with this session running outside Herdr: its session file names a live pid (not a recycled one), or a
 * process resumes it by id. → pid or null */
export function outside(sys, session) {
  const dir = RD.claudeSessionsDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { /* no Claude Code here */ }
  for (const f of files) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    if (d?.sessionId === session && pidIsThatClaude(sys, d)) return Number(d.pid);
  }
  if (!/^[0-9A-Za-z-]{8,}$/.test(session ?? "")) return null;
  const p = sys.exec("pgrep", ["-f", "--", `([-]-resume|[-]r)[ =]${session}`]);
  if (p.code === 0) return Number(p.stdout.trim().split(/\s+/)[0]) || null;
  return null;
}

/** The pid of a session file is still that Claude: it exists and started within 10 minutes before `startedAt`. */
export function pidIsThatClaude(sys, d) {
  const pid = Number(d?.pid);
  if (!pid) return false;
  const p = sys.exec("ps", ["-o", "lstart=", "-p", String(pid)]);
  if (p.code !== 0 || !p.stdout.trim()) return false;
  const started = Number(d.startedAt || 0) / 1000;
  const began = Date.parse(p.stdout.trim().replace(/\s+/g, " ")) / 1000;
  if (!started || Number.isNaN(began)) return true; // alive and its start can't be read: better not open a second one
  return started - began >= -5 && started - began <= 600;
}
