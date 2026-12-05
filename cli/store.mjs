// The store: one JSON file with the hires, one folder of waiting messages per hire.
// Every write goes to a temp file and is renamed, under a lock folder, so the CLI and the daemon never
// read half a file or lose each other's change.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export function homeDir() {
  if (process.env.HIRES_HOME) return process.env.HIRES_HOME;
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  const home = path.join(base, "herdr-hires"), before = path.join(base, "herdr-familiars"); // its name before 0.2
  if (!fs.existsSync(home) && fs.existsSync(before)) try {
    fs.renameSync(before, home);
    if (fs.existsSync(path.join(home, "familiars.json"))) fs.renameSync(path.join(home, "familiars.json"), path.join(home, "hires.json"));
  } catch { /* another process moved it */ }
  return home;
}
export function appHome() {
  return process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app");
}
export const paths = () => {
  const h = homeDir();
  return {
    home: h,
    db: path.join(h, "hires.json"),
    lock: path.join(h, "lock"),
    inbox: path.join(h, "inbox"),
    letters: path.join(h, "letters"),
    sent: path.join(h, "sent"),
    screens: path.join(h, "screens"),
    pid: path.join(h, "daemon.pid"),
    log: path.join(h, "daemon.log"),
    config: path.join(h, "config.json"),
  };
};

export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

let held = 0; // the lock is reentrant inside one process: post() inside update() must not wait for itself

/** Runs fn while holding the lock folder. A lock older than 10 s is a crashed holder's and is taken. */
export function withLock(fn) {
  if (held) { held++; try { return fn(); } finally { held--; } }
  const { lock, home } = paths();
  fs.mkdirSync(home, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) fs.rmSync(lock, { recursive: true, force: true });
      } catch { /* gone already */ }
      if (i > 200) throw new Error("hire: the store is locked (another hire command is stuck?)");
      sleepMs(25);
    }
  }
  held = 1;
  try {
    return fn();
  } finally {
    held = 0;
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function load() {
  try {
    const { familiars, ...d } = JSON.parse(fs.readFileSync(paths().db, "utf8"));
    return { version: 1, hires: {}, ...(familiars && !d.hires ? { hires: familiars } : {}), ...d }; // "familiars" before 0.2
  } catch {
    return { version: 1, hires: {} };
  }
}

export function save(db) {
  writeAtomic(paths().db, JSON.stringify(db, null, 2) + "\n");
}

/** Change the store under the lock: fn(db) mutates it; what fn returns is returned. */
export function update(fn) {
  return withLock(() => {
    const db = load();
    const out = fn(db);
    save(db);
    return out;
  });
}

export function config() {
  try {
    return JSON.parse(fs.readFileSync(paths().config, "utf8"));
  } catch {
    return {};
  }
}

export function saveConfig(c) {
  writeAtomic(paths().config, JSON.stringify(c, null, 2) + "\n");
}

// ── inbox: a message waits here until its hire can read it; once delivered it moves to sent/ with where it went ──
// Every inbox operation runs under the lock, so a release, an untell or a delivery never races another one.
let seq = 0;
const LONG = 1500; // longer than this, the full text goes to a file and the line points to it
const KEEP_SENT = 50; // delivered messages remembered per hire (hire ls --json shows them)
export const ID_RE = /^[A-Za-z0-9._:@-]{1,120}$/; // an id the caller chose (tell --id): it names nothing on disk

function readDir(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    try { out.push({ ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), _file: path.join(dir, f) }); } catch { /* half written: next time */ }
  }
  return out;
}

/** The message with this id, waiting or delivered, or null. */
export function findMessage(name, id) {
  return withLock(() => readDir(path.join(paths().inbox, name)).find((m) => m.id === id)
    ?? readDir(path.join(paths().sent, name)).find((m) => m.id === id) ?? null);
}

/** Queue a message. With msg.id (the caller's), a second post with the same id returns the first and adds nothing. */
export function post(name, msg) {
  return withLock(() => {
    const { inbox, letters } = paths();
    if (msg.id != null) {
      if (!ID_RE.test(String(msg.id))) throw new Error(`hire: a message id is letters, digits and . _ : @ - (got "${msg.id}")`);
      const had = findMessage(name, String(msg.id));
      if (had) return { ...had, duplicate: true };
    }
    const dir = path.join(inbox, name);
    fs.mkdirSync(dir, { recursive: true });
    const key = `${String(Date.now()).padStart(14, "0")}-${String(seq++).padStart(6, "0")}-${crypto.randomBytes(3).toString("hex")}`; // sorts in order
    const m = { id: msg.id != null ? String(msg.id) : key, at: new Date().toISOString(), from: msg.from || "someone", kind: msg.kind || "message", text: String(msg.text ?? "") };
    for (const k of ["env", "urgent", "hold", "after", "listen"]) if (msg[k] != null && msg[k] !== false) m[k] = msg[k];
    if (m.text.length > LONG) {
      const file = path.join(letters, `${name}-${key}.txt`);
      writeAtomic(file, m.text);
      m.file = file;
    }
    writeAtomic(path.join(dir, `${key}.json`), JSON.stringify(m));
    return m;
  });
}

/** The messages on their way to a hire. One held for its listen's opening (`after`, `hire event` out of hours) is not
 * on its way yet: it counts once its time comes, or as soon as anything else for that hire is (then it travels along,
 * like the toolkit's pending messages that go in with the opening). `all`: every queued one, held or not. */
export function waiting(name, { now = new Date(), all = false } = {}) {
  const msgs = withLock(() => readDir(path.join(paths().inbox, name)));
  if (all) return msgs;
  const due = (m) => !m.after || Date.parse(m.after) <= +now;
  return msgs.some(due) ? msgs : [];
}

/** Delivered messages of a hire, oldest first (the last KEEP_SENT). */
export function sent(name) {
  return withLock(() => readDir(path.join(paths().sent, name)));
}

/** Change fields of waiting messages (e.g. when a "hold if focused" notice went out). */
export function mark(msgs, fields) {
  withLock(() => {
    for (const m of msgs) {
      if (!fs.existsSync(m._file)) continue;
      const { _file, ...rest } = m;
      writeAtomic(_file, JSON.stringify({ ...rest, ...fields }));
    }
  });
}

/** The messages reached their hire: they move to sent/, with where they went ({at, terminal, seq}) when known. */
export function done(msgs, delivered = {}) {
  withLock(() => {
    const byName = new Set();
    for (const m of msgs) {
      if (!fs.existsSync(m._file)) continue;
      const name = path.basename(path.dirname(m._file));
      const { _file, ...rest } = m;
      writeAtomic(path.join(paths().sent, name, path.basename(_file)), JSON.stringify({ ...rest, delivered: { at: new Date().toISOString(), ...delivered } }));
      fs.rmSync(_file, { force: true });
      byName.add(name);
    }
    for (const name of byName) {
      const dir = path.join(paths().sent, name);
      const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
      for (const f of files.slice(0, Math.max(0, files.length - KEEP_SENT))) fs.rmSync(path.join(dir, f), { force: true });
    }
  });
}

/** Take back a message not delivered yet. → "removed" | "delivered" | "missing" */
export function untell(name, id) {
  return withLock(() => {
    const m = readDir(path.join(paths().inbox, name)).find((x) => x.id === id);
    if (m) { fs.rmSync(m._file, { force: true }); return "removed"; }
    return readDir(path.join(paths().sent, name)).some((x) => x.id === id) ? "delivered" : "missing";
  });
}

/** Everything a hire has queued goes away with it (release, forget). → the waiting messages it had */
export function dropInbox(name) {
  return withLock(() => {
    const msgs = readDir(path.join(paths().inbox, name));
    fs.rmSync(path.join(paths().inbox, name), { recursive: true, force: true });
    fs.rmSync(path.join(paths().sent, name), { recursive: true, force: true });
    return msgs;
  });
}
