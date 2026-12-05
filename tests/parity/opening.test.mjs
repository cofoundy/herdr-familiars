// toolkit#375 fila 23 · Abriendo: the wake opens `claude --resume` with no message in its argv; the messages are
// delivered (and only then marked delivered) once the woken Claude is ready, mute terminals included; a terminal with
// no status and no signals is not idle; a `--resume` that dies loses nothing and is reopened without a twin; stuck
// after 180 s. Reproduces cofoundy-toolkit sesiones.py `ciclo` (the `abriendo` block), es_mudo, estado_mudo,
// sesion_de_pid. The person hears about it from attention's stuck pass (it reads opening.problem).
import test from "node:test";
import assert from "node:assert/strict";
import { freshHome, herdrPlus, putToSleep, PROMPT_SCREEN } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const W = await import("../../cli/wake.mjs");
const get = (n) => store.load().hires[n];

test("the wake opens Claude with no message; delivered and marked only when it is ready", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "op1", dir: root });
  putToSleep(A, store, h, "op1");
  assert.equal(A.tell(h.sys, "op1", "the build is red", { from: "ci" }).did, "woke");
  const f = get("op1");
  assert.equal(f.state, "waking");
  const argv = h.terminals[f.terminal].argv;
  assert.ok(argv.includes("--resume"));
  assert.ok(!argv.some((a) => String(a).includes("the build is red")), "no message in the argv");
  A.tick(h.sys); // still starting (working)
  assert.equal(store.waiting("op1").length, 1, "not delivered while it starts");
  assert.equal(h.sent.length, 0);
  h.idle(f.terminal, 5);
  A.tick(h.sys);
  assert.equal(get("op1").state, "awake");
  assert.match(h.sent.at(-1)[1], /^📨 ci: the build is red/);
  assert.equal(store.waiting("op1").length, 0);
  const [m] = store.sent("op1");
  assert.equal(m.delivered.terminal, f.terminal);
  assert.equal(m.delivered.seq, 5, "delivered with hc's turn");
  A.forget(h.sys, "op1");
});

test("a mute terminal (no status) is not idle without signals; ready with its prompt on screen and its session file", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "mute", dir: root });
  putToSleep(A, store, h, "mute");
  A.tell(h.sys, "mute", "hello", { from: "ana" });
  const f = get("mute");
  h.mute(f.terminal);
  A.tick(h.sys);
  assert.equal(get("mute").state, "waking", "no status and no signals: not idle");
  assert.equal(store.waiting("mute").length, 1);
  h.screens[f.terminal] = PROMPT_SCREEN;
  A.tick(h.sys);
  assert.equal(store.waiting("mute").length, 1, "its prompt alone is not enough: the session file must say it is this session");
  h.sessionFile(f.terminal, f.session);
  A.tick(h.sys);
  assert.equal(get("mute").state, "awake");
  assert.equal(store.waiting("mute").length, 0);
  const send = h.calls.filter((c) => c[0] === "hc" && c[1] === "send").at(-1);
  assert.ok(!send.includes("--if"), "a mute terminal has no status for --if idle");
  A.forget(h.sys, "mute");
});

test("a dialog on a mute screen is not ready", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "dlg", dir: root });
  putToSleep(A, store, h, "dlg");
  A.tell(h.sys, "dlg", "hi", { from: "x" });
  const f = get("dlg");
  h.mute(f.terminal);
  h.sessionFile(f.terminal, f.session);
  h.screens[f.terminal] = "Do you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel\n";
  A.tick(h.sys);
  assert.equal(store.waiting("dlg").length, 1);
  A.forget(h.sys, "dlg");
});

test("the resume dies before it is ready: the message stays and it opens again, never two at once", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "dies", dir: root });
  putToSleep(A, store, h, "dies");
  A.tell(h.sys, "dies", "keep me", { from: "x" });
  const first = get("dies").terminal;
  h.terminals[first].state = "finished"; // claude --resume crashed
  A.tick(h.sys);
  const f = get("dies");
  assert.notEqual(f.terminal, first, "opened again");
  assert.equal(f.state, "waking");
  assert.equal(store.waiting("dies").length, 1, "the message was not lost");
  assert.equal(h.resumes(f.session).length, 1, "one Claude for the session");
  h.idle(f.terminal);
  A.tick(h.sys);
  assert.equal(get("dies").state, "awake");
  assert.match(h.sent.at(-1)[1], /keep me/);
  A.forget(h.sys, "dies");
});

test("not ready in 180 s: its reason on opening.problem, which attention's stuck notice tells; a live Claude is never reopened", async () => {
  const AT = await import("../../cli/attention.mjs");
  const h = herdrPlus();
  A.create(h.sys, { name: "slow", dir: root });
  putToSleep(A, store, h, "slow");
  A.tell(h.sys, "slow", "hi", { from: "x" });
  const t = get("slow").terminal;
  A.tick(h.sys, new Date(Date.now() + 60e3));
  assert.equal(get("slow").opening.problem, undefined);
  A.tick(h.sys, new Date(Date.now() + (W.ABRIR_S + 1) * 1000));
  const f = get("slow");
  assert.match(f.opening.problem, /not ready after 180 s/);
  assert.equal(AT.stuckReason(h.sys, f), f.opening.problem, "attention tells the person this reason");
  assert.equal(h.notes.length, 0, "wake itself notifies nobody: one owner for that notice");
  assert.equal(get("slow").terminal, t, "its Claude still runs: not reopened");
  assert.equal(h.resumes(f.session).length, 1);
  h.idle(t);
  A.tick(h.sys, new Date(Date.now() + (W.ABRIR_S + 40) * 1000));
  assert.equal(get("slow").state, "awake");
  assert.equal(get("slow").opening ?? null, null, "ready later: delivered, the opening and its problem gone");
  A.forget(h.sys, "slow");
});

test("while it opens, another wake does not take it over", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "own", dir: root });
  putToSleep(A, store, h, "own");
  A.tell(h.sys, "own", "a", { from: "x" });
  assert.equal(A.claimWake("own", Date.now() + 120e3), false, "an opening wake is not stale after WAKING_S");
  assert.equal(A.tell(h.sys, "own", "b", { from: "y" }).did, "queued");
  assert.equal(h.resumes(get("own").session).length, 1);
  A.forget(h.sys, "own");
});
