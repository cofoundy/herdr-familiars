// toolkit#375 fila 2 · `/sleep now`, `--until`, and what it left undone in its first message: `hire sleep --now` sleeps
// at the first idle (no second look), `--until` sets its alarm, and `--note` (what it left undone) travels in the first
// message after it wakes and is let go only once that message was delivered (a `--resume` that dies keeps it).
// Reproduces cofoundy-toolkit sesiones.py mensaje_al_despertar, soltar_al_despertar (and `sleep now` → dormir_ya).
import test from "node:test";
import assert from "node:assert/strict";
import { freshHome, herdrPlus } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const get = (n) => store.load().hires[n];

function ask(h, name, opts) {
  const f = get(name);
  process.env.HIRE_NAME = name; process.env.HC_TERMINAL_ID = f.terminal;
  try { return A.sleepRequest(h.sys, opts); } finally { delete process.env.HIRE_NAME; delete process.env.HC_TERMINAL_ID; }
}

test("--now sleeps at the first idle; without it, two looks", () => {
  const h = herdrPlus();
  const a = A.create(h.sys, { name: "now", dir: root });
  ask(h, "now", { now: true });
  h.idle(a.terminal, 1);
  A.tick(h.sys);
  assert.equal(get("now").state, "asleep");
  const b = A.create(h.sys, { name: "later", dir: root });
  ask(h, "later", {});
  h.idle(b.terminal, 1);
  A.tick(h.sys);
  assert.equal(get("later").state, "falling");
  A.forget(h.sys, "now"); A.forget(h.sys, "later");
});

test("--until sets its alarm; --note is in the first message and is let go only when delivered", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "left", dir: root });
  const r = ask(h, "left", { now: true, until: "+1h", why: "the review", note: "answer Ana's two questions" });
  assert.ok(r.alarm);
  h.idle(f.terminal, 1);
  A.tick(h.sys);
  assert.equal(get("left").state, "asleep");
  assert.equal(get("left").alarms.length, 1);
  A.tell(h.sys, "left", "LGTM", { from: "ana" });
  const first = get("left").terminal;
  h.terminals[first].state = "finished"; // the resume dies before it is ready
  A.tick(h.sys);
  assert.equal(get("left").note, "answer Ana's two questions", "kept: nothing was delivered");
  const t = get("left").terminal;
  h.idle(t);
  A.tick(h.sys);
  assert.match(h.sent.at(-1)[1], /📨 ana: LGTM .*You left off at: answer Ana's two questions/);
  assert.equal(get("left").note, "", "let go once delivered");
  assert.equal(get("left").lastNote, "answer Ana's two questions");
  A.forget(h.sys, "left");
});

test("a plain hire gets its note as written (the layer's words), before the messages", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "plainnote", dir: root });
  store.update((d) => { d.hires.plainnote.plain = true; });
  ask(h, "plainnote", { now: true, note: "[evento externo] Te dormiste con /sleep now dejando pendiente: X" });
  h.idle(f.terminal, 1);
  A.tick(h.sys);
  A.tell(h.sys, "plainnote", "texto del cliente", { from: "wsp" });
  h.idle(get("plainnote").terminal);
  A.tick(h.sys);
  assert.equal(h.sent.at(-1)[1], "[evento externo] Te dormiste con /sleep now dejando pendiente: X ⏎ texto del cliente");
  A.forget(h.sys, "plainnote");
});
