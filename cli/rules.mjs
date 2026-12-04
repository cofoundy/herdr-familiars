// Pure rules: no files, no processes. Everything here is tested in tests/rules.test.mjs.

export const NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const MAX_LINE = 1800; // a message typed into Claude's prompt stays one line, this long at most

/** "+30m", "+2h", "+1d", "09:30" (next time it is that hour), or anything Date can parse. → Date or null */
export function parseWhen(text, now = new Date()) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  const rel = s.match(/^\+(\d+)\s*(m|min|h|d)$/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const ms = unit.startsWith("m") ? 60e3 : unit === "h" ? 3600e3 : 86400e3;
    return new Date(now.getTime() + n * ms);
  }
  const hm = s.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const d = new Date(now);
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    if (Number(hm[1]) > 23 || Number(hm[2]) > 59) return null;
    if (d <= now) d.setDate(d.getDate() + 1);
    return d;
  }
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

export function validName(name) {
  return NAME_RE.test(String(name ?? ""));
}

/** One line for Claude's prompt: newlines become " ⏎ ", cut at MAX_LINE. */
export function oneLine(text, max = MAX_LINE) {
  const s = String(text ?? "").replace(/\r?\n+/g, " ⏎ ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** What a message looks like when it reaches a familiar. */
export function letter(msg) {
  const from = msg.from || "someone";
  const icon = msg.kind === "alarm" ? "⏰" : msg.kind === "webhook" ? "🪝" : "📨";
  const full = msg.file ? ` (full text: ${msg.file})` : "";
  return `${icon} ${from}: ${oneLine(msg.text)}${full}`;
}

/** The first prompt of a familiar that wakes up: who woke it, what waits for it, why it slept. */
export function wakePrompt(f, msgs = []) {
  const parts = [];
  if (msgs.length) parts.push(msgs.map(letter).join("\n"));
  else parts.push("☀️ You were woken up by hand.");
  if (f.why) parts.push(`You went to sleep because: ${oneLine(f.why, 300)}.`);
  if (f.note) parts.push(`You left off at: ${oneLine(f.note, 400)}.`);
  return oneLine(parts.join(" "));
}

/** Appended to Claude's system prompt every time a familiar starts or wakes. */
export function identityPrompt(f, cli = "familiar") {
  return [
    `You are ${f.name}, a familiar: a long-lived Claude Code agent with a name, living in its own Herdr space.`,
    f.about ? `What you do: ${oneLine(f.about, 600)}` : "",
    `People and other agents reach you by name (\`${cli} tell ${f.name} "..."\`); their messages arrive as a line starting with 📨, ⏰ (an alarm) or 🪝 (a webhook).`,
    `When you are done and only waiting for something, put yourself to sleep: \`${cli} sleep --why "<what you wait for>" --note "<where you left off>"\` (add \`--until <time>\` to be woken at a time). Asleep you hold no memory and spend no tokens; you wake up right here, with this whole conversation, when someone writes to you or your alarm rings.`,
    `Reply in the language of the message that woke you.`,
    `To set an alarm without sleeping: \`${cli} alarm ${f.name} --at <time> "<what to do>"\`. To talk to another familiar: \`${cli} tell <name> "..."\`. To see them all: \`${cli} ls\`.`,
  ].filter(Boolean).join(" ");
}

/** The next alarm of a familiar, or null. */
export function nextAlarm(f) {
  const xs = (f.alarms ?? []).filter((a) => a.at).sort((a, b) => a.at.localeCompare(b.at));
  return xs[0] ?? null;
}

/** Alarms that are due, and the ones still waiting. */
export function splitDue(f, now = new Date()) {
  const due = [], later = [];
  for (const a of f.alarms ?? []) (new Date(a.at) <= now ? due : later).push(a);
  return { due, later };
}

/** What Herdr says about a terminal (an `hc ls` row or `hc get`) → idle | working | blocked | shell | gone */
export function terminalState(t) {
  if (!t || (t.state && t.state !== "live")) return "gone";
  const status = typeof t.status === "string" ? t.status : t.status?.state;
  const app = t.agent ?? t.status?.app;
  const fg = t.foreground?.argv?.[0] ?? "";
  if (app !== "claude-code" && !/(^|\/)claude$/.test(fg)) return "shell";
  if (status === "working") return "working";
  if (status === "blocked") return "blocked";
  return "idle"; // idle, done, or not reported yet
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");
export function shortTime(iso, now = new Date()) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return null;
  const hm = `${d.getHours()}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return `today ${hm}`;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${hm}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${hm}`;
}

/** What the card of a sleeping familiar shows. */
export function cardView(f, extra = {}, now = new Date()) {
  const wakes = [`someone writes to it: familiar tell ${f.name} "…"`];
  for (const a of [...(f.alarms ?? [])].sort((a, b) => a.at.localeCompare(b.at))) {
    wakes.unshift(`⏰ ${shortTime(a.at, now) ?? a.at}${a.text ? ` · ${oneLine(a.text, 80)}` : ""}`);
  }
  if (extra.webhook) wakes.push(`a webhook: POST ${extra.webhook}/tell/${f.name}`);
  return {
    name: f.name,
    about: f.about || "",
    face: extra.face ?? null,
    since: f.sleptAt ? shortTime(f.sleptAt, now) : null,
    why: f.why || "",
    note: f.note || "",
    wakes,
    waiting: extra.waiting ?? 0,
    state: f.state,
  };
}

/** A stable color per name, for its face. */
export function colorOf(name) {
  const palette = ["#7C5CFF", "#FF7A59", "#2BB673", "#2D9CDB", "#F2C94C", "#EB5757", "#9B51E0", "#00B8A9"];
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return palette[h % palette.length];
}

/** A round, bubbly face: open eyes (awake) or closed eyes and a small z (asleep). 64×64 SVG. */
export function faceSvg(name, mood = "awake", color = colorOf(name)) {
  const eyes = mood === "asleep"
    ? `<path d="M19 34 q5 4 10 0 M35 34 q5 4 10 0" stroke="#1d1d1f" stroke-width="3" fill="none" stroke-linecap="round"/>`
    : `<circle cx="24" cy="32" r="4.2" fill="#1d1d1f"/><circle cx="40" cy="32" r="4.2" fill="#1d1d1f"/><circle cx="25.4" cy="30.6" r="1.4" fill="#fff"/><circle cx="41.4" cy="30.6" r="1.4" fill="#fff"/>`;
  const mouth = mood === "asleep"
    ? `<ellipse cx="32" cy="44" rx="3" ry="2" fill="#1d1d1f" opacity=".7"/>`
    : `<path d="M27 42 q5 5 10 0" stroke="#1d1d1f" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
  const z = mood === "asleep" ? `<text x="47" y="17" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" fill="#1d1d1f" opacity=".75">z</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">`
    + `<circle cx="32" cy="34" r="25" fill="${color}"/>`
    + `<ellipse cx="25" cy="22" rx="9" ry="5" fill="#fff" opacity=".28"/>`
    + `<circle cx="17" cy="41" r="4" fill="#fff" opacity=".22"/><circle cx="47" cy="41" r="4" fill="#fff" opacity=".22"/>`
    + eyes + mouth + z + `</svg>`;
}

/** The spacebar live.json entry for a familiar's space, or null to leave it as it is. */
export function liveEntry(f, faces) {
  if (f.state === "asleep") return { icon: faces.asleep, shape: "silhouette", label: "asleep", tone: "quiet", tooltip: oneLine(f.why || "asleep", 240) };
  if (f.state === "falling") return { icon: faces.asleep, shape: "silhouette", label: "falling asleep", tone: "quiet" };
  if (f.state === "awake") return { icon: faces.awake, shape: "silhouette", motion: "breathe", tooltip: oneLine(f.about || f.name, 240) };
  return { icon: faces.awake, shape: "silhouette" };
}
