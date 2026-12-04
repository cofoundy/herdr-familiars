// Everything that talks to Herdr (`hc` and `herdr-app`). The `sys` argument lets the tests run the same steps
// against a fake Herdr; in real use it is `realSys`.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import os from "node:os";

export const realSys = {
  exec(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: opts.timeout ?? 15000, env: process.env });
    return { code: r.status ?? (r.error ? 127 : 1), stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error ? String(r.error.message) : "") };
  },
  sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
};

function json(r) {
  if (r.code !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

/** Live terminals by address, or null if hc didn't answer. */
export function hcLs(sys) {
  const d = json(sys.exec("hc", ["ls", "--json"]));
  if (!d) return null;
  return Object.fromEntries((d.terminals ?? []).map((t) => [t.address, t]));
}
export const hcGet = (sys, t) => json(sys.exec("hc", ["get", t, "--json"]));
export const appLs = (sys) => json(sys.exec("herdr-app", ["ls"]));
export const appDo = (sys, cmd, args) => {
  const flat = [];
  for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== null) flat.push(`--${k}`, typeof v === "string" ? v : JSON.stringify(v));
  const r = sys.exec("herdr-app", ["do", cmd, ...flat]);
  return { ok: r.code === 0, data: json(r), err: (r.stderr || r.stdout || "").trim() };
};

/** Where a terminal sits: {space, tab, pane} from `herdr-app ls`, or null. */
export function placeOf(sys, terminal) {
  const d = appLs(sys);
  for (const s of d?.spaces ?? []) {
    if (s.machine) continue;
    for (const t of s.tabs ?? []) {
      for (const tr of t.terminals ?? []) if (tr.terminal === terminal) return { space: s.id, tab: t.id, pane: tr.pane, spaceName: s.name };
    }
  }
  return null;
}

export function spaceExists(sys, id) {
  return Boolean((appLs(sys)?.spaces ?? []).find((s) => s.id === id));
}

export const newId = (prefix) => prefix + crypto.randomBytes(16).toString("hex");

export function loginShell() {
  return process.env.SHELL || (os.platform() === "darwin" ? "/bin/zsh" : "/bin/bash");
}

/** The argv that starts (or resumes) a familiar's Claude Code in its folder, and leaves a shell when it exits. */
export function claudeArgv(f, { resume, prompt, system }) {
  const sh = loginShell();
  const claude = [
    "claude",
    "--allowed-tools", "Bash(familiar *)", // a familiar sleeps, sets alarms and writes to others without a permission prompt
    ...(resume ? ["--resume", f.session] : ["--session-id", f.session]),
    "--name", f.name,
    "--append-system-prompt", system,
    ...(f.flags ?? []),
    ...(prompt ? [prompt] : []),
  ];
  return [sh, "-lic", 'cd -- "$1" 2>/dev/null; shift; "$@"; exec "$0" -li', sh, f.dir, "env", `FAMILIAR_NAME=${f.name}`, ...claude];
}

/** A new terminal for the familiar in a space and tab (made if Herdr doesn't know them). → address or null */
export function runInTab(sys, f, argv, { space, tab }) {
  const r = sys.exec("hc", ["run", "--bg", "--keep", "--no-parent", "--no-notify", "--json", "--cwd", f.dir,
    "--label", `herdr.space=${space}`, "--label", `herdr.tab=${tab}`, "--label", `familiar.name=${f.name}`, "--", ...argv]);
  return json(r)?.address ?? null;
}

/** Wait (a little) until the app shows the tab: renaming it before fails. */
export function waitForTab(sys, tab, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const d = appLs(sys);
    if ((d?.spaces ?? []).some((s) => (s.tabs ?? []).some((t) => t.id === tab))) return true;
    sys.sleep(150);
  }
  return false;
}

export function killTerminal(sys, t) {
  sys.exec("hc", ["kill", t]);
  for (let i = 0; i < 15; i++) {
    if (sys.exec("hc", ["rm", t]).code === 0) return true;
    sys.sleep(200);
  }
  return false;
}
