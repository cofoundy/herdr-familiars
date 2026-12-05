// toolkit#375 fila 5 · Delivering to a live session: idle now, busy when its turn ends, a burst is one wake
// (debounce), one delivery per hire per pass, "on screen" notifies first and delivers S seconds later; tell --json
// queues under the lock with an id (a retry adds nothing), untell takes one back, and `hire ls --json` says of each
// message whether it was delivered, to which terminal and with which seq. Reproduces cofoundy-toolkit sesiones.py
// entregar, Herdr.puntero and the pending part of `ciclo` (DEBOUNCE_S, VISTA_S).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const P = await import("../../cli/plug.mjs");
const get = (n) => store.load().hires[n];
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");
const hire = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: process.env });

test("idle: typed in now; busy: it waits for the end of the turn, never over a turn that started", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d1", dir: root });
  h.idle(f.terminal);
  assert.equal(A.tell(h.sys, "d1", "one", { from: "a" }).did, "delivered");
  h.terminals[f.terminal].status = "working";
  assert.equal(A.tell(h.sys, "d1", "two", { from: "b" }).did, "queued");
  A.tick(h.sys);
  assert.equal(store.waiting("d1").length, 1);
  h.idle(f.terminal);
  A.tick(h.sys);
  assert.equal(h.sent.at(-1)[1], "📨 b: two");
  const send = h.calls.filter((c) => c[1] === "send").at(-1);
  assert.deepEqual(send.slice(-2), ["--if", "idle"], "hc only types if it is still idle");
  A.forget(h.sys, "d1");
});

test("a burst to a sleeping hire with debounce is one wake, with all of it, in one delivery", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "d2", dir: root });
  putToSleep(A, store, h, "d2");
  store.update((d) => { d.hires.d2.debounce = 90; });
  for (const w of ["a", "b", "c"]) P.tellQueued("d2", w, { from: "client" });
  A.tick(h.sys);
  assert.equal(get("d2").state, "asleep", "inside the burst window: no wake yet");
  A.tick(h.sys, new Date(Date.now() + 91e3));
  const f = get("d2");
  assert.equal(f.state, "waking");
  h.idle(f.terminal);
  A.tick(h.sys, new Date(Date.now() + 92e3));
  const sends = h.calls.filter((c) => c[1] === "send");
  assert.equal(sends.length, 1, "one delivery");
  assert.match(sends[0][3], /📨 client: a ⏎ 📨 client: b ⏎ 📨 client: c/);
  A.forget(h.sys, "d2");
});

test("urgent skips the burst window", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "d3", dir: root });
  putToSleep(A, store, h, "d3");
  store.update((d) => { d.hires.d3.debounce = 90; });
  P.tellQueued("d3", "now please", { from: "x", urgent: true });
  A.tick(h.sys);
  assert.equal(get("d3").state, "waking");
  A.forget(h.sys, "d3");
});

test("on screen: a notice first, the message S seconds later", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d4", dir: root });
  h.idle(f.terminal);
  h.front = f.tab;
  P.tellQueued("d4", "the client wrote", { from: "wsp", hold: 120 });
  A.tick(h.sys);
  assert.equal(h.notes.length, 1, "notified");
  assert.equal(store.waiting("d4").length, 1, "not typed in while the person may be answering");
  A.tick(h.sys, new Date(Date.now() + 60e3));
  assert.equal(store.waiting("d4").length, 1);
  A.tick(h.sys, new Date(Date.now() + 121e3));
  assert.equal(store.waiting("d4").length, 0);
  assert.equal(h.notes.length, 1);
  h.front = null;
  P.tellQueued("d4", "not on screen", { from: "wsp", hold: 120 });
  A.tick(h.sys);
  assert.equal(store.waiting("d4").length, 0, "its tab is not in front: delivered at once");
  A.forget(h.sys, "d4");
});

test("tell --json queues and returns {id, queued}; the same id twice adds nothing; untell takes one back", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "d5", dir: root });
  const r = hire("tell", "d5", "--json", "--id", "abc-1", "--from", "bus:copilot", "hello");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { id: "abc-1", queued: true });
  const again = JSON.parse(hire("tell", "d5", "--json", "--id", "abc-1", "hello").stdout);
  assert.equal(again.duplicate, true);
  assert.equal(store.waiting("d5").length, 1);
  assert.equal(hire("tell", "d5", "--json", "--id", "../x", "hi").status, 1, "an id names nothing on disk");
  P.tellQueued("d5", "second", { id: "abc-2" });
  assert.equal(hire("untell", "d5", "abc-2").status, 0);
  assert.equal(store.waiting("d5").length, 1);
  assert.equal(hire("untell", "d5", "nope").status, 1);
  A.forget(h.sys, "d5");
});

test("ls --json says of each message if it was delivered, where and with which seq", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d6", dir: root });
  P.tellQueued("d6", "first", { id: "m1" });
  Object.assign(h.terminals[f.terminal], { status: "idle", turn: 7 });
  A.tick(h.sys);
  P.tellQueued("d6", "second", { id: "m2" });
  h.terminals[f.terminal].status = "working";
  const out = JSON.parse(hire("ls", "--json").stdout).hires.find((x) => x.name === "d6");
  for (const k of ["state", "session", "terminal", "space", "tab", "alarms", "group", "why", "note", "sleptAt", "wokeAt", "lastError", "messages"]) assert.ok(k in out, k);
  const [m1, m2] = out.messages;
  assert.deepEqual([m1.id, m1.delivered.terminal, m1.delivered.seq], ["m1", f.terminal, 7]);
  assert.equal(m2.delivered, null);
  assert.equal(out.waiting, 1);
  A.forget(h.sys, "d6");
});

test("hc send fails: not delivered, the message stays queued and goes on the next pass (accepted = the engine's)", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d7", dir: root });
  h.idle(f.terminal);
  const inner = h.sys.exec;
  h.sys.exec = (cmd, args, o) => (cmd === "hc" && args[0] === "send" ? { code: 1, stdout: "", stderr: "paste failed" } : inner(cmd, args, o));
  const r = A.tell(h.sys, "d7", "must not be lost", { from: "x" });
  assert.notEqual(r.did, "delivered");
  assert.equal(store.waiting("d7").length, 1);
  assert.equal(store.sent("d7").length, 0, "never marked delivered");
  h.sys.exec = inner;
  A.tick(h.sys);
  assert.equal(store.waiting("d7").length, 0);
  assert.match(h.sent.at(-1)[1], /must not be lost/);
  A.forget(h.sys, "d7");
});

test("the engine types as itself: hc send goes without the caller's HC_TERMINAL_ID (no <hc from=…> around a layer's words)", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d8", dir: root });
  h.idle(f.terminal);
  const inner = h.sys.exec;
  let env = null;
  h.sys.exec = (cmd, args, o) => { if (cmd === "hc" && args[0] === "send") env = o?.env; return inner(cmd, args, o); };
  process.env.HC_TERMINAL_ID = "t1md";
  try { A.tell(h.sys, "d8", "texto del cliente", { from: "wsp" }); } finally { delete process.env.HC_TERMINAL_ID; h.sys.exec = inner; }
  assert.ok(env, "an explicit environment");
  assert.equal("HC_TERMINAL_ID" in env, false);
  assert.equal(env.PATH, process.env.PATH, "the rest of it stays");
  A.forget(h.sys, "d8");
});

test("a turn that ended unseen (hc status done) is typed into without --if, which hc's --if can't express; idle keeps the guard", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d9", dir: root });
  Object.assign(h.terminals[f.terminal], { status: "done", turn: 4 });
  A.tell(h.sys, "d9", "after a done turn", { from: "x" });
  const send = h.calls.filter((c) => c[0] === "hc" && c[1] === "send").at(-1);
  assert.ok(!send.includes("--if"), "done: no --if (hc would refuse it every pass)");
  assert.equal(store.waiting("d9").length, 0, "delivered");
  h.terminals[f.terminal].status = "idle";
  A.tell(h.sys, "d9", "on an idle one", { from: "x" });
  assert.deepEqual(h.calls.filter((c) => c[0] === "hc" && c[1] === "send").at(-1).slice(-2), ["--if", "idle"]);
  A.forget(h.sys, "d9");
});

test("a burst longer than one delivery is never cut: the first ones go now, the rest in the next one", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "d10", dir: root });
  h.terminals[f.terminal].status = "working";
  const big = (c) => c.repeat(1400);
  for (const c of ["a", "b", "c", "d"]) P.tellQueued("d10", big(c), { from: "x" });
  h.idle(f.terminal);
  A.tick(h.sys);
  const first = h.sent.at(-1)[1];
  assert.ok(first.length <= 4000 && !first.endsWith("…"), "nothing cut");
  assert.ok(first.includes(big("a")) && first.includes(big("b")) && !first.includes(big("d")));
  assert.equal(store.waiting("d10").length, 2, "what didn't fit is still waiting");
  h.idle(f.terminal);
  A.tick(h.sys);
  h.idle(f.terminal);
  A.tick(h.sys);
  assert.equal(store.waiting("d10").length, 0);
  assert.ok(h.sent.some(([, t]) => t.includes(big("d"))));
  A.forget(h.sys, "d10");
});
