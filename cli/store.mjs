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

/** Runs fn while holding the lock folder. A lock older than 10 s is a crashed holder's and is taken. */
export function withLock(fn) {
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
  try {
    return fn();
  } finally {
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

// ── inbox: a message waits here until its hire can read it ──
let seq = 0;
const LONG = 1500; // longer than this, the full text goes to a file and the line points to it

export function post(name, msg) {
  const { inbox, letters } = paths();
  const dir = path.join(inbox, name);
  fs.mkdirSync(dir, { recursive: true });
  const id = `${String(Date.now()).padStart(14, "0")}-${String(seq++).padStart(6, "0")}-${crypto.randomBytes(3).toString("hex")}`; // sorts in order
  const m = { id, at: new Date().toISOString(), from: msg.from || "someone", kind: msg.kind || "message", text: String(msg.text ?? "") };
  if (m.text.length > LONG) {
    const file = path.join(letters, `${name}-${id}.txt`);
    writeAtomic(file, m.text);
    m.file = file;
  }
  writeAtomic(path.join(dir, `${id}.json`), JSON.stringify(m));
  return m;
}

export function waiting(name) {
  const dir = path.join(paths().inbox, name);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch { return []; }
  const out = [];
  for (const f of files) {
    try { out.push({ ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), _file: path.join(dir, f) }); } catch { /* half written: next time */ }
  }
  return out;
}

export function done(msgs) {
  for (const m of msgs) fs.rmSync(m._file, { force: true });
}
