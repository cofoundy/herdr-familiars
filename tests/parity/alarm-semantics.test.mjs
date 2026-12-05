// toolkit#375 fila 7 · Alarms: one left during a pass is never overwritten (#386/#423: the daemon consumed `later`
// from an old snapshot), one alarm is never delivered twice, one due while the hire is waking travels with that wake,
// and an alarm's wake says which alarms are still set (#386). Reproduces cofoundy-toolkit sesiones.py toque,
// toque_siguiente, que_toque and the consume-if-unchanged step of `ciclo` (emit_si).
import test from "node:test";
import assert from "node:assert/strict";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const AL = await import("../../cli/alarms.mjs");
const get = (n) => store.load().hires[n];
const soon = (s) => new Date(Date.now() + s * 1000);

test("an alarm set while the daemon is in the middle of its pass survives (#423)", () => {
  const h = herdrPlus();
  const a = A.create(h.sys, { name: "first", dir: root });
  A.create(h.sys, { name: "second", dir: root });
  A.alarm("second", "+1m", "due one");
  h.idle(a.terminal);
  store.post("first", { from: "x", text: "hi" });
  // while the daemon delivers to "first", "second" sets itself a new alarm (its snapshot is already taken)
  const inner = h.sys.exec;
  let once = false;
  h.sys.exec = (cmd, args, o) => {
    if (!once && cmd === "hc" && args[0] === "send") { once = true; A.alarm("second", "+3h", "set during the pass"); }
    return inner(cmd, args, o);
  };
  A.tick(h.sys, soon(61));
  h.sys.exec = inner;
  const left = get("second").alarms;
  assert.deepEqual(left.map((x) => x.text), ["set during the pass"], "the new one stays; only the due one was consumed");
  assert.equal(store.waiting("second").filter((m) => m.kind === "alarm").length, 1);
  A.forget(h.sys, "first"); A.forget(h.sys, "second");
});

test("one alarm is posted and delivered once, even if two passes see it", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "once", dir: root });
  A.alarm("once", "+1m", "standup");
  assert.equal(AL.ringDue("once", soon(61)).length, 1);
  assert.equal(AL.ringDue("once", soon(62)).length, 0);
  h.idle(f.terminal);
  A.tick(h.sys, soon(63)); A.tick(h.sys, soon(64));
  assert.equal(h.sent.filter(([, t]) => /standup/.test(t)).length, 1);
  A.forget(h.sys, "once");
});

test("an alarm due while the hire is waking travels with that wake, it doesn't ring on its own", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "ride", dir: root });
  putToSleep(A, store, h, "ride");
  A.alarm("ride", "+1m", "check the deploy");
  A.tell(h.sys, "ride", "the client wrote", { from: "wsp" });
  const t = get("ride").terminal;
  A.tick(h.sys, soon(61)); // the alarm comes due while it opens
  assert.equal(get("ride").terminal, t, "no second wake");
  h.idle(t);
  A.tick(h.sys, soon(62));
  const sends = h.calls.filter((c) => c[1] === "send");
  assert.equal(sends.length, 1, "one delivery");
  assert.match(sends[0][3], /📨 wsp: the client wrote ⏎ ⏰ alarm: check the deploy/);
  A.forget(h.sys, "ride");
});

test("an alarm's wake says which alarms are still set, so it doesn't set them again (#386)", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "note", dir: root });
  putToSleep(A, store, h, "note", { until: "+1m", why: "nothing yet" });
  A.alarm("note", "+5h", "weekly report");
  A.tick(h.sys, soon(61));
  h.idle(get("note").terminal);
  A.tick(h.sys, soon(62));
  assert.match(h.sent.at(-1)[1], /^⏰ alarm: nothing yet.*still set.*⏰ .* · weekly report/);
  A.forget(h.sys, "note");
});

test("a plain hire gets the still-set note only in the layer's words (config alarm_note)", () => {
  const f = { name: "p", plain: true, alarms: [{ id: "a", at: soon(3600).toISOString(), text: "toque" }] };
  assert.equal(AL.stillSet(f, { plain: true, cfg: {} }), "");
  assert.match(AL.stillSet(f, { plain: true, cfg: { alarm_note: "sigue en pie: {list}", sign: { lang: "es" } } }), /^sigue en pie: ⏰ (hoy|\S{3}) \d\d:\d\d · toque$/);
});
