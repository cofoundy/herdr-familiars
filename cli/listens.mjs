// Listens: who wakes which hire. `hire listen pm --from "wsp:51987…" --why "the quote"` says that a message from
// that sender is for `pm`; a tool on top then calls `hire event --from <sender> -- <text>` and the engine finds the
// hire, honours its hours and tells it. One owner per sender (another hire takes it only with --take), a reason, an
// end date (`until`, 21 days by default) after which the daemon prunes it, and opening hours outside of which only
// an urgent event goes in at once (the rest waits for the opening).
//
// They live in ONE append-only file shared by every box of a person (`config.listens_file`, default
// <home>/listens.jsonl), one JSON row per change: {op, id, hire, host, from, why, until, hours, ts}. A sync tool can
// merge two boxes' copies line by line (git `merge=union`): the state is the fold of every row in `ts` order, and
// an `add` for a sender ends any other open listen of it, so two boxes that both took one agree on the later one.
// `after_write` (a command, `sh -c`) runs after each write: the layer's sync. The rest of the store stays local:
// a box only delivers the events of its own listens (`host` = `config.machine` or the hostname).
// Ported from cofoundy-toolkit sesiones.py (toolkit#375 rows 15-16): emit, fold, listen, drop, podar, podar_aqui,
// revisar, por_persona, _registrar_base, horario_espera, diferido.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import * as store from "./store.mjs";
import * as R from "./rules.mjs";
import * as HR from "./hours.mjs";
import { Oops } from "./oops.mjs";

export const LISTEN_DAYS = 21; // ESPERA_DIAS: a listen nobody renews ends after three weeks
const ID_RE = /^[A-Za-z0-9._:@-]{1,120}$/;

/** A sender is already someone else's: exit 3 (`--take` moves it). */
export class Taken extends Oops {
  constructor(msg, owner) { super(msg); this.owner = owner; }
}

const expand = (p) => (p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);
export const file = (cfg = store.config()) => (typeof cfg.listens_file === "string" && cfg.listens_file.trim() ? expand(cfg.listens_file.trim()) : path.join(store.homeDir(), "listens.jsonl"));
export const host = (cfg = store.config()) => (typeof cfg.machine === "string" && cfg.machine.trim() ? cfg.machine.trim() : os.hostname());

/** Every row of the file, in file order; a half-written or foreign line is skipped. */
export function rows(cfg = store.config()) {
  let text = "";
  try { text = fs.readFileSync(file(cfg), "utf8"); } catch { return []; }
  const out = [];
  for (const ln of text.split("\n")) {
    if (!ln.trim()) continue;
    try { const r = JSON.parse(ln); if (r && r.op && r.id && r.ts) out.push(r); } catch { /* next line */ }
  }
  return out;
}

/** The fold: id → listen {id, hire, host, from, why, until, hours, since, ts, status: open|dropped|replaced, …}. */
export function fold(list) {
  const out = {};
  const sorted = list.map((r, i) => [r, i]).sort((a, b) => (a[0].ts < b[0].ts ? -1 : a[0].ts > b[0].ts ? 1 : a[1] - b[1]));
  for (const [r] of sorted) {
    if (r.op === "add") {
      for (const l of Object.values(out)) {
        if (l.status === "open" && l.from === r.from && l.id !== r.id) Object.assign(l, { status: "replaced", replacedBy: r.id, endedAt: r.ts });
      }
      out[r.id] = { id: r.id, hire: r.hire, host: r.host, from: r.from, why: r.why ?? null, until: r.until ?? null, hours: r.hours ?? null,
        since: r.ts, ts: r.ts, status: "open", by: r.by ?? null };
      continue;
    }
    const l = out[r.id];
    if (!l) continue;
    l.ts = r.ts;
    if (r.op === "update") Object.assign(l, r.set ?? {});
    else if (r.op === "drop") Object.assign(l, { status: "dropped", reason: r.reason ?? null, endedAt: r.ts });
  }
  return out;
}

const live = (l, now) => l.status === "open" && !(l.until && Date.parse(l.until) <= +now);

/** Open listens (an expired one no longer listens, even before the daemon prunes it). `here`: only this box's. */
export function open({ now = new Date(), here = false, cfg = store.config(), all = false } = {}) {
  const me = host(cfg);
  return Object.values(fold(rows(cfg))).filter((l) => (all ? l.status === "open" : live(l, now)) && (!here || l.host === me));
}

function append(list, cfg) {
  if (!list.length) return;
  const f = file(cfg);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, list.map((r) => JSON.stringify(r)).join("\n") + "\n"); // one write: lines stay whole
  afterWrite(cfg, f);
}

/** The layer's sync after each write (`after_write`, `sh -c`), in the background: a slow push never holds a tick. */
export function afterWrite(cfg = store.config(), f = file(cfg)) {
  const cmd = typeof cfg.after_write === "string" ? cfg.after_write.trim() : "";
  if (!cmd) return false;
  try {
    const p = spawn("/bin/sh", ["-c", cmd], { detached: true, stdio: "ignore", env: { ...process.env, HIRE_LISTENS_FILE: f } });
    p.on("error", () => {});
    p.unref();
    return true;
  } catch { return false; }
}

const stamp = () => new Date().toISOString();
const newId = () => `l${crypto.randomBytes(4).toString("hex")}`;

/** `--until`: +3d, an ISO time, or a bare date (that whole day, until 23:59 here). → ISO */
export function untilOf(text, now = new Date()) {
  const s = String(text).trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:00`) : R.parseWhen(s, now);
  if (!d || isNaN(d)) throw new Oops(`hire: I can't read the date "${text}" (+3d, 2026-12-20, or an ISO time)`);
  return d.toISOString();
}

/** `hire listen <h> --from X [--why] [--until] [--hours] [--take] [--id]`. → {id, hire, host, from, …, state:
 * registered | renewed | taken | duplicate, replaced?}. Taken (exit 3) when another hire has it and no --take. */
export function listen(name, { from, why, until, hours, take = false, id, now = new Date() } = {}) {
  const cfg = store.config();
  const sender = String(from ?? "").trim();
  if (!sender) throw new Oops("hire listen <name> --from <who> [--why W] [--until T] [--hours H] [--take]");
  if (!store.load().hires[name]) throw new Oops(`hire: nobody is called "${name}"`);
  if (id != null && !ID_RE.test(String(id))) throw new Oops(`hire: a listen id is letters, digits and . _ : @ - (got "${id}")`);
  if (hours != null && hours !== true) HR.parseHours(hours);
  const end = until != null && until !== true ? untilOf(until, now) : new Date(+now + (Number(cfg.listen_days) > 0 ? Number(cfg.listen_days) : LISTEN_DAYS) * 86400e3).toISOString();
  const me = host(cfg);
  return store.withLock(() => {
    const all = fold(rows(cfg));
    if (id != null && all[id]) return { ...all[id], state: "duplicate" };
    const ofSender = Object.values(all).filter((l) => live(l, now) && l.from === sender);
    const own = ofSender.find((l) => l.hire === name && l.host === me);
    const other = ofSender.find((l) => !(l.hire === name && l.host === me));
    const w = why === true || why == null ? null : String(why).trim().slice(0, 200) || null;
    const h = hours === true || hours == null ? null : String(hours).trim();
    if (own && !other) {
      const set = { until: end, ...(w ? { why: w } : {}), ...(h != null ? { hours: h } : {}), ...(w && w !== own.why ? { since: stamp() } : {}) };
      append([{ op: "update", id: own.id, set, hire: name, host: me, from: sender, ts: stamp() }], cfg);
      const l = { ...own, ...set };
      rehold(name, l, now);
      return { ...l, state: "renewed" };
    }
    if (other && !take) {
      throw new Taken(`hire: ${sender} is ${other.hire}'s (on ${other.host}): one sender, one hire. --take moves it here.`, { hire: other.hire, host: other.host, id: other.id });
    }
    const row = { op: "add", id: id != null ? String(id) : newId(), hire: name, host: me, from: sender, why: w, until: end, hours: h, ts: stamp(), by: process.env.HIRE_NAME || process.env.USER || null };
    append([row], cfg);
    const l = { ...row, since: row.ts, status: "open" };
    rehold(name, l, now);
    return { ...l, state: other ? "taken" : "registered", ...(other ? { replaced: { hire: other.hire, host: other.host, id: other.id } } : {}) };
  });
}

/** `hire drop <h> --from X | --id ID`: its open listens of this box that match. → {dropped: [ids]} (Oops if none) */
export function drop(name, { from, id } = {}) {
  const cfg = store.config();
  const me = host(cfg);
  if (!from && !id) throw new Oops("hire drop <name> --from <who> | --id <listen id>");
  return store.withLock(() => {
    const mine = Object.values(fold(rows(cfg))).filter((l) => l.status === "open" && l.hire === name && l.host === me);
    const hits = mine.filter((l) => (id && (l.id === id || (String(id).length >= 4 && l.id.startsWith(id)))) || (from && l.from === String(from).trim()));
    if (!hits.length) throw new Oops(`hire: ${name} doesn't listen to ${from ?? id} here (it listens to: ${mine.map((l) => l.from).join(", ") || "nobody"})`);
    append(hits.map((l) => ({ op: "drop", id: l.id, hire: name, host: me, from: l.from, reason: "dropped", ts: stamp() })), cfg);
    return { dropped: hits.map((l) => l.id) };
  });
}

/** The daemon's prune (podar_aqui): this box's listens past `until` end, unless their hire is awake (an awake hire
 * keeps them until it sleeps, like the toolkit's live sessions). A listen of a hire this box no longer has ends too.
 * → log lines */
export function prune(now = new Date(), db = store.load()) {
  const cfg = store.config();
  const me = host(cfg);
  const gone = [];
  for (const l of Object.values(fold(rows(cfg)))) {
    if (l.status !== "open" || l.host !== me || !l.until || Date.parse(l.until) > +now) continue;
    const f = db.hires[l.hire];
    if (f && (f.state === "awake" || f.state === "waking" || f.state === "falling")) continue;
    gone.push(l);
  }
  if (!gone.length) return [];
  store.withLock(() => append(gone.map((l) => ({ op: "drop", id: l.id, hire: l.hire, host: me, from: l.from, reason: "expired", ts: stamp() })), cfg));
  return gone.map((l) => `${l.hire}: no longer listens to ${l.from} (it ended ${l.until.slice(0, 10)})`);
}

/** Where an event from `from` goes: this box's listen, or the boxes that have one. */
export function ownerOf(from, now = new Date()) {
  const cfg = store.config();
  const me = host(cfg);
  const ofSender = open({ now, cfg }).filter((l) => l.from === String(from).trim());
  return { here: ofSender.find((l) => l.host === me) ?? null, elsewhere: ofSender.filter((l) => l.host !== me).map((l) => ({ hire: l.hire, host: l.host, id: l.id })) };
}

/** When an event from this listen may go in: now (null) or the next opening of its hours. */
export function heldUntil(l, now = new Date(), urgent = false) {
  if (urgent || !l?.hours) return null;
  let h;
  try { h = HR.parseHours(l.hours); } catch { return null; } // unreadable hours: deliver (better too early than never)
  if (HR.inHours(now, h)) return null;
  const at = HR.nextOpen(now, h);
  return at ? at.toISOString() : null;
}

/** New hours on a listen: its held messages wait for the new opening (or go now if it is open now). */
function rehold(name, l, now) {
  for (const m of store.waiting(name, { all: true })) {
    if (m.listen !== l.id || !m.after || m.urgent) continue;
    const after = heldUntil(l, now);
    if (after !== m.after) store.mark([m], { after: after ?? undefined });
  }
}

/** `hire ls --listens --by-from`: one row per sender with the hires (and boxes) that listen to it. */
export function byFrom(list) {
  const out = {};
  for (const l of list) {
    const r = out[l.from] ??= { from: l.from, hires: [], listens: [] };
    const who = `${l.hire}@${l.host}`;
    if (!r.hires.includes(who)) r.hires.push(who);
    r.listens.push(l);
  }
  return Object.values(out).sort((a, b) => b.hires.length - a.hires.length || a.from.localeCompare(b.from));
}

/** One listen as `hire ls --listens --json` gives it. */
export function view(l, now = new Date(), me = host()) {
  return { id: l.id, hire: l.hire, host: l.host, here: l.host === me, from: l.from, why: l.why ?? null, until: l.until ?? null, hours: l.hours ?? null,
    since: l.since, expired: Boolean(l.until && Date.parse(l.until) <= +now), open: l.hours ? !heldUntil(l, now) : true,
    status: l.status ?? "open", ...(l.reason ? { reason: l.reason } : {}) };
}
