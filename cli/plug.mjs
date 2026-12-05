// The plugs a layer on top uses (a tool that already runs its own Claude sessions and wants the engine to wake and
// deliver for them): adopt a session from outside, plain hires, a queued tell with an id and an environment, untell,
// release, and the `hire ls --json` contract. Design: cofoundy core/docs/research/2026-12-04_motor-unico/diseno.md §2.
import fs from "node:fs";
import path from "node:path";
import * as store from "./store.mjs";
import * as R from "./rules.mjs";
import * as H from "./herdr.mjs";
import * as RD from "./ready.mjs";
import * as A from "./actions.mjs";
import { Oops } from "./oops.mjs";

export class Busy extends Oops {} // exit 3: try again on the next pass

const SESSION_RE = /^[0-9A-Za-z-]{8,64}$/;
const GROUP_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;

/** A Claude Code session becomes a hire, from outside it. With a live terminal it is awake there; without one it is
 * asleep (its next message wakes it). `plain`: resumed as itself, and messages typed in as they are. */
export function adoptSession(sys, { name, session, dir, terminal, group, about, plain = false, flags = [], debounce }) {
  if (!R.validName(name)) throw new Oops("hire: a name is lowercase letters, digits and dashes, starting with a letter");
  if (!SESSION_RE.test(session ?? "")) throw new Oops("hire: --session takes a Claude Code session id");
  const folder = path.resolve(dir || process.cwd());
  if (!fs.existsSync(folder)) throw new Oops(`hire: no folder ${folder}`);
  if (group != null && !GROUP_RE.test(group)) throw new Oops("hire: a group is a short name (letters, digits, spaces, . _ -)");
  const look = terminal ? RD.liveState(sys, terminal, session) : { state: "gone" };
  const place = terminal && look.state !== "gone" ? H.placeOf(sys, terminal) ?? {} : {};
  const awake = !["gone", "shell"].includes(look.state);
  const f = store.update((db) => {
    if (db.hires[name]) throw new Oops(`hire: ${name} already exists`);
    const taken = Object.values(db.hires).find((x) => x.session === session);
    if (taken) throw new Oops(`hire: that session is already ${taken.name}`);
    return (db.hires[name] = {
      name, dir: folder, about: about || "", flags, session, state: awake ? "awake" : "asleep", created: new Date().toISOString(), alarms: [],
      terminal: look.state === "gone" ? null : terminal, space: place.space, tab: place.tab,
      ...(awake ? { wokeAt: new Date().toISOString() } : { sleptAt: new Date().toISOString() }),
      ...(plain ? { plain: true } : {}), ...(group ? { group } : {}), ...(debounce != null ? { debounce: Number(debounce) } : {}),
    });
  });
  if (f.terminal) sys.exec("hc", ["label", f.terminal, `hire.name=${name}`, `hire.session=${session}`]);
  A.faces(name);
  A.paintLive();
  A.ensureDaemon();
  return f;
}

/** Queue a message and return: the daemon delivers it. A repeated id adds nothing. → {id, queued, duplicate?, delivered?} */
export function tellQueued(name, text, { from, id, env, urgent, hold } = {}) {
  if (!String(text ?? "").trim()) throw new Oops("hire: nothing to say");
  const db = store.load();
  if (!db.hires[name]) throw new Oops(`hire: nobody is called "${name}"`);
  for (const k of Object.keys(env ?? {})) if (!H.ENV_KEY.test(k)) throw new Oops(`hire: --env ${k}: a variable name is letters, digits and _`);
  const m = store.post(name, {
    from: from || A.me(db)?.name || process.env.USER || "someone", text, id,
    env: env && Object.keys(env).length ? env : undefined, urgent: urgent || undefined, hold: Number(hold) > 0 ? Number(hold) : undefined,
  });
  A.ensureDaemon();
  return { id: m.id, queued: !m.delivered, ...(m.duplicate ? { duplicate: true } : {}), ...(m.delivered ? { delivered: m.delivered } : {}) };
}

/** Let go of a hire without touching its terminal, and hand back what it had not received yet. */
export function release(sys, name) {
  const out = store.update((db) => {
    const f = db.hires[name];
    if (!f) throw new Oops(`hire: nobody is called "${name}"`);
    if (f.state === "waking" || f.state === "falling") throw new Busy(`hire: ${name} is ${f.state}; try again in a moment`);
    const queue = store.dropInbox(name).map(({ _file, ...m }) => m);
    delete db.hires[name];
    return { name, session: f.session, state: f.state, terminal: f.terminal ?? null, card: f.card ?? null, space: f.space ?? null, tab: f.tab ?? null, queue };
  });
  A.paintLive();
  return out;
}

const brief = ({ _file, text, env, ...m }) => ({ ...m, text: R.oneLine(text, 300), ...(env ? { env: Object.keys(env) } : {}) });

/** One hire as `hire ls --json` gives it: the contract a layer reads. */
export function lsView(f) {
  const waiting = store.waiting(f.name);
  const sent = store.sent(f.name).slice(-10);
  return {
    ...f,
    name: f.name, state: f.state, session: f.session, dir: f.dir, about: f.about || "", group: f.group ?? null, plain: Boolean(f.plain),
    terminal: f.terminal ?? null, space: f.space ?? null, tab: f.tab ?? null, card: f.card ?? null,
    alarms: R.alarmsOf(f), why: f.why || "", note: f.note || "", sleptAt: f.sleptAt ?? null, wokeAt: f.wokeAt ?? null,
    lastError: f.lastError ?? null, stuck: f.stuck ?? null, opening: f.opening ?? null, flags: f.flags ?? [],
    waiting: waiting.length,
    messages: [...sent.map((m) => ({ ...brief(m), delivered: m.delivered })), ...waiting.map((m) => ({ ...brief(m), delivered: null }))],
  };
}
