// What hires do: be born, get a message, fall asleep, wake up. The CLI and the daemon both call these.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import * as R from "./rules.mjs";
import { scene } from "./scene.mjs";
import * as H from "./herdr.mjs";
import * as attention from "./attention.mjs";
import * as S from "./sleep.mjs";

export const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "hire.mjs");
export const CARD_MOD = "hire-card";
export const ROSTER_MOD = "hire-roster";
const SHIM = path.join(os.homedir(), ".local", "bin", "hire");

export class Oops extends Error {}

export function log(line) {
  try {
    fs.mkdirSync(store.paths().home, { recursive: true });
    fs.appendFileSync(store.paths().log, `${new Date().toISOString()} ${line}\n`);
  } catch { /* logging never breaks a hire */ }
}

/** How agents should call the CLI: `hire` when the shim is on PATH, else node + the full path. */
export function cliRef() {
  const onPath = (process.env.PATH ?? "").split(path.delimiter).includes(path.dirname(SHIM));
  return fs.existsSync(SHIM) && onPath ? "hire" : `node "${CLI}"`;
}

// ── faces ──
export function faces(name) {
  const dir = path.join(store.appHome(), "data", "hires", "faces");
  const out = {};
  for (const mood of ["awake", "asleep"]) {
    const file = path.join(dir, `${name}-${mood}.svg`);
    const svg = R.faceSvg(name, mood);
    let had = null;
    try { had = fs.readFileSync(file, "utf8"); } catch { /* not drawn yet */ }
    if (had !== svg) store.writeAtomic(file, svg); // a new face style replaces the old drawing
    out[mood] = file;
    out[`${mood}Rel`] = path.relative(store.appHome(), file);
  }
  // the sidebar list shows the asleep face at full strength: there the card's frame already says it sleeps
  const bright = path.join(dir, `${name}-asleep-bright.svg`);
  const brightSvg = R.faceSvg(name, "asleep").replace(' opacity="0.7"', "");
  let had = null;
  try { had = fs.readFileSync(bright, "utf8"); } catch { /* not drawn yet */ }
  if (had !== brightSvg) store.writeAtomic(bright, brightSvg);
  out.brightRel = path.relative(store.appHome(), bright);
  return out;
}

/** The room it sleeps in, for its card: drawn once per style, like its faces. */
export function scenes(name, about = "") {
  const sc = scene(name, { about });
  // Herdr keeps a picture by its path: a redrawn room gets a new name, and the old drawings of this hire go
  const dir = path.join(store.appHome(), "data", "hires", "scenes");
  const tag = crypto.createHash("sha1").update(sc.svg).digest("hex").slice(0, 8);
  const file = path.join(dir, `${name}-${tag}.svg`);
  if (!fs.existsSync(file)) {
    store.writeAtomic(file, sc.svg);
    for (const old of fs.readdirSync(dir)) if (old !== path.basename(file) && (old === `${name}.svg` || new RegExp(`^${name}-[0-9a-f]{8}\\.svg$`).test(old))) fs.rmSync(path.join(dir, old), { force: true });
  }
  return { rel: path.relative(store.appHome(), file), ratio: sc.ratio, head: sc.head };
}

// ── the sidebar: a "Hires" list above Herdr's agents list, in each of the person's own layouts ──
export function sidebar(on) {
  const app = store.appHome();
  const dir = path.join(app, "layouts");
  let shipped = new Set();
  try {
    shipped = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(app, "installed.json"), "utf8")))
      .filter((k) => k.startsWith("layout:")).map((k) => k.slice(7)));
  } catch { /* an older Herdr: every layout file counts as the person's */ }
  const changed = [], theirs = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { /* no layouts yet */ }
  for (const file of files) {
    const name = file.slice(0, -5);
    let tree;
    try { tree = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")); } catch { continue; }
    if (!(on ? R.addRoster(tree, ROSTER_MOD) : R.removeRoster(tree))) continue;
    if (shipped.has(name)) { theirs.push(name); continue; }
    store.writeAtomic(path.join(dir, file), JSON.stringify(tree, null, 2) + "\n");
    changed.push(name);
  }
  store.update((d) => { d.sidebar = on ? (changed.length ? "on" : "none") : "off"; });
  if (changed.length) return { ok: true, message: `sidebar → ${on ? "a Hires list in" : "no Hires list in"} ${changed.join(", ")}${on ? " (undo: hire sidebar off)" : ""}` };
  if (on && theirs.length) return { ok: false, message: `sidebar → ${theirs.join(", ")} ${theirs.length > 1 ? "are" : "is"} Herdr's own and takes no new blocks. Make it yours with \`herdr-app do layout.clone --name ${theirs[0]}\`, then run \`hire sidebar\`.` };
  return { ok: !on, message: on ? "sidebar → no layout with an agents list to put it next to" : "sidebar → no Hires list to take away" };
}

/** Faces in herdr-spacebar's sidebar, when it is installed. Entries we wrote and no longer need go away. */
export function paintLive(db = store.load()) {
  const app = store.appHome();
  if (!fs.existsSync(path.join(app, "mods", "spacebar"))) return false;
  const file = path.join(app, "data", "spacebar", "live.json");
  let live = {};
  try { live = JSON.parse(fs.readFileSync(file, "utf8")); } catch { live = {}; }
  const mine = new Set(db.liveKeys ?? []);
  for (const k of mine) delete live[k];
  const keys = [];
  for (const f of Object.values(db.hires)) {
    if (!f.space) continue;
    live[f.space] = R.liveEntry(f, faces(f.name));
    keys.push(f.space);
  }
  store.writeAtomic(file, JSON.stringify(live, null, 2));
  if (JSON.stringify(keys) !== JSON.stringify(db.liveKeys ?? [])) store.update((d) => { d.liveKeys = keys; });
  return true;
}

// ── the daemon: one per machine, started on demand ──
export function daemonPid() {
  try {
    const pid = Number(fs.readFileSync(store.paths().pid, "utf8"));
    if (pid) { process.kill(pid, 0); return pid; }
  } catch { /* not running */ }
  return null;
}

/** Starts the daemon if it isn't running. It runs as a herdr-core terminal of its own (no space or tab labels, so
 * Herdr doesn't show it): a process started from a hire's terminal would die when that terminal is killed to
 * put the hire to sleep (measured on Linux, 2026-12-03). Without hc, a detached child. */
export function ensureDaemon(sys = H.realSys) {
  if (process.env.HIRES_NO_DAEMON) return null;
  const pid = daemonPid();
  if (pid) return pid;
  fs.mkdirSync(store.paths().home, { recursive: true });
  const env = ["HIRES_HOME", "HERDR_APP_HOME", "XDG_STATE_HOME"].filter((k) => process.env[k]).map((k) => `${k}=${process.env[k]}`);
  const r = sys.exec("hc", ["run", "--bg", "--rm", "--no-parent", "--no-notify", "--json", "--name", "hire-daemon", "--cwd", os.homedir(), "--label", "hire.daemon=1",
    "--", "/bin/sh", "-c", 'exec "$@" >>"$0" 2>&1', store.paths().log, "env", ...env, process.execPath, CLI, "daemon", "run"]);
  if (r.code === 0) {
    for (let i = 0; i < 20 && !daemonPid(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    return daemonPid();
  }
  const out = fs.openSync(store.paths().log, "a");
  const child = spawn(process.execPath, [CLI, "daemon", "run"], { detached: true, stdio: ["ignore", out, out], env: process.env });
  child.unref();
  return child.pid;
}

export function stopDaemon() {
  const pid = daemonPid();
  if (pid) try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
  return pid;
}

// ── who am I ──
export function me(db = store.load()) {
  const byName = process.env.HIRE_NAME && db.hires[process.env.HIRE_NAME];
  if (byName) return byName;
  const s = process.env.CLAUDE_CODE_SESSION_ID, t = process.env.HC_TERMINAL_ID;
  return Object.values(db.hires).find((f) => (s && f.session === s) || (t && f.terminal === t)) ?? null;
}

function need(db, name) {
  const f = db.hires[name];
  if (!f) {
    const known = Object.keys(db.hires);
    throw new Oops(`hire: nobody is called "${name}"${known.length ? ` (there is ${known.join(", ")})` : ". Make one: hire new <name>"}`);
  }
  return f;
}

function rename(sys, kind, id, name) {
  if (id) H.appDo(sys, `${kind}.rename`, { id, name });
}

// ── born ──
export function create(sys, { name, dir, about, flags = [] }) {
  if (!R.validName(name)) throw new Oops("hire: a name is lowercase letters, digits and dashes, starting with a letter (scout, pr-buddy)");
  const folder = path.resolve(dir || process.cwd());
  if (!fs.existsSync(folder)) throw new Oops(`hire: no folder ${folder}`);
  const f = { name, dir: folder, about: about || "", flags, session: crypto.randomUUID(), state: "awake", created: new Date().toISOString(), alarms: [] };
  store.update((db) => {
    if (db.hires[name]) throw new Oops(`hire: ${name} already exists (hire ls)`);
    db.hires[name] = f;
  });
  const space = H.newId("sp"), tab = H.newId("tb");
  const intro = `Hi ${name}, you were just created. Say hello in one line (who you are and what you do), then go to sleep until someone needs you.`;
  const t = H.runInTab(sys, f, H.claudeArgv(f, { resume: false, prompt: intro, system: R.identityPrompt(f, cliRef()) }), { space, tab });
  if (!t) {
    store.update((db) => { delete db.hires[name]; });
    throw new Oops("hire: Herdr didn't start the terminal (is herdr-core running? try `hc ls`)");
  }
  H.waitForTab(sys, tab);
  rename(sys, "space", space, name);
  rename(sys, "tab", tab, name);
  store.update((db) => Object.assign(db.hires[name], { space, tab, terminal: t }));
  faces(name);
  paintLive();
  ensureDaemon();
  log(`${name}: born in ${t}`);
  return { ...f, space, tab, terminal: t };
}

/** This Claude Code session becomes a hire (it gets its identity the next time it wakes). */
export function adopt(sys, { name, about }) {
  if (!R.validName(name)) throw new Oops("hire: a name is lowercase letters, digits and dashes, starting with a letter");
  const session = process.env.CLAUDE_CODE_SESSION_ID, t = process.env.HC_TERMINAL_ID;
  if (!session || !t) throw new Oops("hire: adopt runs inside Claude Code in a Herdr terminal (no CLAUDE_CODE_SESSION_ID or HC_TERMINAL_ID here)");
  const place = H.placeOf(sys, t) ?? {};
  const f = store.update((db) => {
    if (db.hires[name]) throw new Oops(`hire: ${name} already exists`);
    const taken = Object.values(db.hires).find((x) => x.session === session);
    if (taken) throw new Oops(`hire: this session is already ${taken.name}`);
    return (db.hires[name] = { name, dir: process.cwd(), about: about || "", flags: [], session, state: "awake", created: new Date().toISOString(), alarms: [], terminal: t, space: place.space, tab: place.tab });
  });
  faces(name);
  paintLive();
  ensureDaemon();
  return f;
}

// ── messages ──
export function tell(sys, name, text, { from, kind = "message" } = {}) {
  if (!String(text ?? "").trim()) throw new Oops("hire: nothing to say (hire tell <name> \"...\")");
  const db = store.load();
  need(db, name);
  const sender = from || me(db)?.name || process.env.USER || "someone";
  store.post(name, { from: sender, kind, text });
  const r = reach(sys, name);
  ensureDaemon();
  return r;
}

/** Get the waiting messages to a hire now if it can take them: deliver, wake, or leave them for the daemon. */
export function reach(sys, name) {
  const db = store.load();
  const f = need(db, name);
  const msgs = store.waiting(name);
  if (!msgs.length) return { name, did: "nothing" };
  const ls = H.hcLs(sys);
  let st = f.terminal && ls ? R.terminalState(ls[f.terminal]) : "gone";
  if (st === "blocked" && attention.yieldMark(sys, f.terminal)) st = "idle"; // only the "needs you" mark: it steps aside
  const stale = f.state === "waking" && Date.now() - Date.parse(f.wakingSince ?? 0) >= WAKING_S * 1000;
  if (f.state === "waking" && !stale) return { name, did: "queued", state: "waking" };
  if (stale || f.state === "asleep" || f.state === "stopped" || (ls && (st === "gone" || st === "shell"))) {
    if (!claimWake(name)) return { name, did: "queued", state: "waking" };
    const t = wake(sys, name, { claimed: true });
    return { name, did: "woke", terminal: t };
  }
  if (f.state === "falling") store.update((d) => { d.hires[name].state = "awake"; }); // a message cancels the nap
  if (st === "idle") {
    deliver(sys, f, msgs);
    return { name, did: "delivered", terminal: f.terminal };
  }
  return { name, did: "queued", state: st };
}

export function deliver(sys, f, msgs) {
  const text = R.oneLine(msgs.map(R.letter).join("\n"), 4000);
  const r = sys.exec("hc", ["send", f.terminal, text], { timeout: 90_000 });
  if (r.code !== 0) { log(`${f.name}: hc send failed: ${r.stderr.trim()}`); return false; }
  store.done(msgs);
  log(`${f.name}: delivered ${msgs.length} message(s)`);
  return true;
}

export function alarm(name, at, text) {
  const when = R.parseWhen(at);
  if (!when) throw new Oops(`hire: I can't read the time "${at}" (use +30m, +2h, +1d, 09:30 or an ISO date)`);
  const a = { id: crypto.randomBytes(4).toString("hex"), at: when.toISOString(), text: text || "wake up" };
  store.update((db) => { need(db, name).alarms = [...(db.hires[name].alarms ?? []), a]; });
  ensureDaemon();
  return a;
}

// ── sleep ──
export function sleepRequest(sys, { why, note, until }) {
  const db = store.load();
  const f = me(db);
  if (!f) throw new Oops("hire: this session isn't a hire. Make it one first: hire adopt <name> --about \"...\"");
  const t = process.env.HC_TERMINAL_ID || f.terminal;
  const gate = S.runBeforeSleep(sys, f);
  if (!gate.ok) { store.update((d) => { d.hires[f.name].lastError = `before_sleep said no: ${gate.out}`; }); throw new Oops(`hire: not asleep yet, before_sleep said no: ${gate.out}`); }
  const ls = H.hcLs(sys);
  const a = until ? alarm(f.name, until, why || "wake up") : null;
  store.update((d) => Object.assign(d.hires[f.name], {
    state: "falling", why: why || "", note: note || "", terminal: t, sleepAsked: new Date().toISOString(), sleepTurn: ls?.[t]?.turn ?? null, idleSeen: 0,
  }));
  paintLive();
  ensureDaemon();
  return { name: f.name, alarm: a, daemon: daemonPid() };
}

/** The daemon puts a hire to sleep once its turn has ended: card beside its terminal, then the terminal goes. */
export function doSleep(sys, name) {
  const f = need(store.load(), name);
  const place = f.terminal ? H.placeOf(sys, f.terminal) : null;
  if (!place) {
    store.update((d) => Object.assign(d.hires[name], { state: "asleep", card: null, terminal: null, sleptAt: new Date().toISOString() }));
    log(`${name}: asleep (its terminal was not on screen, no card)`);
    return null;
  }
  const screen = sys.exec("hc", ["read", f.terminal, "--lines", "0"]);
  if (screen.code === 0) store.writeAtomic(path.join(store.paths().screens, `${name}.txt`), screen.stdout);
  const card = H.appDo(sys, "pane.split", { pane: place.pane, direction: "right", mod: CARD_MOD, props: { name } });
  const cardPane = card.data?.pane;
  if (cardPane) H.appDo(sys, "pane.rename", { pane: cardPane, name: `${name} · asleep` }); // its header names it, not the mod
  if (!card.ok || !cardPane) {
    store.update((d) => Object.assign(d.hires[name], { state: "awake", lastError: `no card: ${card.err}` }));
    log(`${name}: stays awake, Herdr didn't open the card (${card.err})`);
    return null;
  }
  H.killTerminal(sys, f.terminal);
  rename(sys, "tab", place.tab, `💤 ${name}`);
  store.update((d) => Object.assign(d.hires[name], {
    state: "asleep", card: { pane: cardPane, tab: place.tab }, space: place.space, tab: place.tab, terminal: null, sleptAt: new Date().toISOString(), lastError: null,
  }));
  paintLive();
  log(`${name}: asleep, card ${cardPane}`);
  return cardPane;
}

// ── wake ──
const WAKING_S = 90; // a wake that hasn't finished in this long crashed: someone else may try

/** Only one process wakes a hire: the one that turns it to "waking" under the lock. → true if it's us */
export function claimWake(name, now = Date.now()) {
  return store.update((d) => {
    const f = d.hires[name];
    if (!f) return false;
    if (f.state === "waking" && now - Date.parse(f.wakingSince ?? 0) < WAKING_S * 1000) return false;
    f.prevState = f.state === "waking" ? f.prevState : f.state;
    f.state = "waking";
    f.wakingSince = new Date(now).toISOString();
    return true;
  });
}

export function wake(sys, name, { claimed = false } = {}) {
  if (!claimed && !claimWake(name)) throw new Oops(`hire: ${name} is already waking up`);
  try {
    return wakeNow(sys, name);
  } catch (e) {
    store.update((d) => { const f = d.hires[name]; if (f?.state === "waking") f.state = f.prevState || "asleep"; });
    throw e;
  }
}

function wakeNow(sys, name) {
  const f = need(store.load(), name);
  const letters = store.waiting(name);
  const argv = H.claudeArgv(f, { resume: true, prompt: R.wakePrompt(f, letters), system: R.identityPrompt(f, cliRef()) });
  let t = null, tab = f.tab, space = f.space;
  if (f.card?.pane) {
    const r = H.appDo(sys, "pane.split", { pane: f.card.pane, direction: "right", argv });
    t = r.data?.terminal ?? null;
    if (t) H.appDo(sys, "pane.close", { pane: f.card.pane });
  }
  if (!t && f.terminal) { // Claude exited and left its shell: the new one takes its place
    const place = H.placeOf(sys, f.terminal);
    if (place) {
      t = H.appDo(sys, "pane.split", { pane: place.pane, direction: "right", argv }).data?.terminal ?? null;
      if (t) { H.killTerminal(sys, f.terminal); tab = place.tab; space = place.space; }
    }
  }
  if (!t) { // its tab is gone: a new tab in its space, or a new space
    const keep = space && H.spaceExists(sys, space);
    space = keep ? space : H.newId("sp");
    tab = H.newId("tb");
    t = H.runInTab(sys, f, argv, { space, tab });
    if (!t) throw new Oops(`hire: couldn't wake ${name} (Herdr didn't start the terminal)`);
    H.waitForTab(sys, tab);
    if (!keep) rename(sys, "space", space, name);
  } else {
    sys.exec("hc", ["label", t, `hire.name=${name}`]);
  }
  rename(sys, "tab", tab, name);
  store.done(letters);
  store.update((d) => Object.assign(d.hires[name], { state: "awake", terminal: t, card: null, tab, space, wokeAt: new Date().toISOString(), why: "", lastNote: f.note || "", note: "" }));
  paintLive();
  log(`${name}: awake in ${t} (${letters.length} message(s))`);
  return t;
}

export function forget(sys, name) {
  const f = need(store.load(), name);
  if (f.card?.pane) H.appDo(sys, "pane.close", { pane: f.card.pane });
  store.update((d) => { delete d.hires[name]; });
  paintLive();
  return f;
}

/** A hire has really lost its Claude: it had a minute to start (right after a start or a wake the terminal
 * isn't listed yet, or its login shell is still on its way to Claude), and no claude runs in its foreground. */
export function ended(sys, f, now = new Date()) {
  const since = Date.parse(f.wokeAt || f.created || 0);
  if (now - since < 60_000) return false;
  const g = f.terminal ? H.hcGet(sys, f.terminal) : null;
  if (!g || g.state !== "live") return true;
  const argv = g.foreground?.argv ?? [];
  return !argv.some((a) => /(^|\/)claude$/.test(a));
}

// ── one pass of the daemon ──
export function tick(sys, now = new Date()) {
  const ls = H.hcLs(sys);
  if (!ls) return ["hc didn't answer"];
  const out = [];
  const db = store.load();
  for (const f0 of Object.values(db.hires)) {
    const name = f0.name;
    try {
      const { due, later } = R.splitDue(f0, now);
      if (due.length) {
        for (const a of due) store.post(name, { from: "alarm", kind: "alarm", text: a.text });
        store.update((d) => { if (d.hires[name]) d.hires[name].alarms = later; });
        out.push(`${name}: ${due.length} alarm(s)`);
      }
      const f = store.load().hires[name];
      if (!f) continue;
      const entry = f.terminal ? ls[f.terminal] : null;
      const st = f.terminal ? R.terminalState(entry) : "gone";
      if (f.state === "falling") {
        if (entry && f.sleepTurn != null && entry.turn > f.sleepTurn + 1) { // its own turn ending counts one
          store.update((d) => { d.hires[name].state = "awake"; });
          out.push(`${name}: someone wrote to it, no nap`);
        } else if (st === "idle") {
          const seen = (f.idleSeen ?? 0) + 1;
          const kids = seen >= 2 ? S.holdForKids(name, f, ls) : null; // its own agents still working: not yet
          if (kids !== null) { if (kids) out.push(kids); }
          else if (seen >= 2) { doSleep(sys, name); out.push(`${name}: asleep`); }
          else store.update((d) => { d.hires[name].idleSeen = seen; });
        } else if (st === "gone" || st === "shell") {
          doSleep(sys, name); out.push(`${name}: asleep (its Claude had ended)`);
        }
      } else if (f.state === "awake" && (st === "gone" || st === "shell") && ended(sys, f, now)) {
        store.update((d) => { d.hires[name].state = "stopped"; });
        out.push(`${name}: its Claude ended (stopped)`);
      }
      const z = S.idleStep(sys, name, { entry, ls, now, doSleep });
      if (z) out.push(z);
      if (store.waiting(name).length) {
        const r = reach(sys, name);
        if (r.did !== "queued" && r.did !== "nothing") out.push(`${name}: ${r.did}`);
      }
    } catch (e) {
      out.push(`${name}: ${e.message}`);
    }
  }
  return out;
}

// ── install ──
export function setup(sys, { quiet = false } = {}) {
  const app = store.appHome();
  if (!fs.existsSync(app)) throw new Oops(`hire: no Herdr app folder at ${app} (install Herdr from https://herdr.dev, or set HERDR_APP_HOME)`);
  // before 0.2 this was herdr-familiars: its card and faces go (the command stays as an alias); the store moves in store.homeDir()
  for (const old of [path.join(app, "mods", "familiar-card"), path.join(app, "data", "familiars"), path.join(app, "data", "familiar-card")])
    fs.rmSync(old, { recursive: true, force: true });
  for (const mod of [CARD_MOD, ROSTER_MOD]) {
    const src = path.join(path.dirname(CLI), "..", "mods", mod);
    const to = path.join(app, "mods", mod);
    fs.mkdirSync(to, { recursive: true });
    for (const file of fs.readdirSync(src)) fs.copyFileSync(path.join(src, file), path.join(to, file));
  }
  const dst = path.join(app, "mods", CARD_MOD);
  store.writeAtomic(path.join(app, "data", "hires", "cli.json"), JSON.stringify({ node: nodePath(), cli: CLI, home: store.paths().home, version: version() }, null, 2));
  fs.mkdirSync(path.dirname(SHIM), { recursive: true });
  store.writeAtomic(SHIM, `#!/bin/sh\nexec "${nodePath()}" "${CLI}" "$@"\n`);
  fs.chmodSync(SHIM, 0o755);
  // its old name stays as an alias: a hire hired before 0.2 remembers `familiar` from its own conversation
  const alias = path.join(path.dirname(SHIM), "familiar");
  store.writeAtomic(alias, `#!/bin/sh\nexec "${nodePath()}" "${CLI}" "$@"\n`);
  fs.chmodSync(alias, 0o755);
  const check = sys.exec("herdr-app", ["check", dst], { timeout: 60_000 });
  const check2 = sys.exec("herdr-app", ["check", path.join(app, "mods", ROSTER_MOD)], { timeout: 60_000 });
  const verdict = (c) => (c.code === 0 ? "check passed" : `check FAILED: ${(c.stderr || c.stdout).trim()}`);
  // the first setup puts the Hires list in the sidebar once; `hire sidebar off` takes it away for good
  const side = store.load().sidebar ? null : sidebar(true).message;
  const lines = [
    `card mod → ${dst} (${verdict(check)})`,
    `sidebar mod → ${path.join(app, "mods", ROSTER_MOD)} (${verdict(check2)})`,
    ...(side ? [side] : []),
    `command  → ${SHIM}${cliRef() === "hire" ? "" : " (not on your PATH: add ~/.local/bin, or call it with node)"}`,
  ];
  if (!quiet) for (const l of lines) console.log(l);
  return check.code === 0 && check2.code === 0;
}

/** The node to record for the card and the shim: the one on PATH (survives upgrades), else this one. */
export function nodePath() {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = path.join(dir, "node");
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ }
  }
  return process.execPath;
}

export function version() {
  try {
    return JSON.parse(fs.readFileSync(path.join(path.dirname(CLI), "..", "package.json"), "utf8")).version;
  } catch { return "0.0.0"; }
}

export function installedVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(store.appHome(), "data", "hires", "cli.json"), "utf8"));
  } catch { return null; }
}
