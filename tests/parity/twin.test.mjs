// toolkit#375 fila 6 · One process per session (orch#237): before a wake, a terminal that already runs the session
// (`--resume <id>` in its command, or labelled hire.session=<id>, or a Claude whose session file says so) gets the
// delivery instead of a second Claude; a session running outside Herdr is never opened again. Reproduces
// cofoundy-toolkit sesiones.py go, sesion_viva, pid_de_sesion_vivo, terminal_de_sesion, huerfanos, es_huerfano.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const TW = await import("../../cli/twin.mjs");
const get = (n) => store.load().hires[n];

test("someone resumed the sleeping session by hand: the message goes there, no second Claude", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "tw1", dir: root });
  const f = putToSleep(A, store, h, "tw1");
  const ext = h.external(["/bin/zsh", "-lic", "claude --resume", "claude", "--resume", f.session]);
  assert.equal(A.tell(h.sys, "tw1", "hi there", { from: "ana" }).did, "woke");
  assert.equal(h.resumes(f.session).length, 1, "only the one that already ran");
  assert.equal(get("tw1").terminal, ext);
  assert.equal(h.panes[f.card.pane], undefined, "its card went away");
  A.tick(h.sys);
  assert.equal(get("tw1").state, "awake");
  assert.deepEqual(h.sent.at(-1).slice(0, 1), [ext]);
  assert.match(h.sent.at(-1)[1], /hi there/);
  A.forget(h.sys, "tw1");
});

test("a terminal labelled with the session counts; a shell left behind is a place, not a twin", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "tw2", dir: root });
  const f = putToSleep(A, store, h, "tw2");
  const t = h.external(["/bin/zsh", "-l"], { fg: ["claude"] });
  h.labels[t] = { "hire.session": f.session };
  assert.deepEqual(TW.twinOf(h.sys, f.session), { terminal: t, live: true });
  Object.assign(h.terminals[t], { agent: "zsh", status: undefined, foreground: { argv: ["/bin/zsh", "-li"] } });
  assert.deepEqual(TW.twinOf(h.sys, f.session), { terminal: t, live: false }, "Claude ended there: its shell stays");
  delete h.panes[f.card.pane]; // its card was closed: the shell's place is where it wakes (with a card, beside the card)
  A.tell(h.sys, "tw2", "back", { from: "x" });
  const g = get("tw2");
  assert.notEqual(g.terminal, t, "a new Claude takes the shell's place");
  assert.equal(h.terminals[t], undefined, "the shell left behind is closed");
  assert.equal(h.resumes(f.session).length, 1);
  A.forget(h.sys, "tw2");
});

test("a Claude whose session file says it is the session counts, whatever its argv", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "tw3", dir: root });
  const f = putToSleep(A, store, h, "tw3");
  const t = h.external(["claude", "-c"]);
  h.sessionFile(t, f.session);
  assert.deepEqual(TW.twinOf(h.sys, f.session), { terminal: t, live: true });
  A.forget(h.sys, "tw3");
});

test("the session runs outside Herdr (a live pid in its session file): nothing is opened, the message waits", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "tw4", dir: root });
  const f = putToSleep(A, store, h, "tw4");
  const pid = 777;
  fs.writeFileSync(path.join(process.env.HIRES_CLAUDE_SESSIONS, `${pid}.json`), JSON.stringify({ pid, sessionId: f.session, startedAt: Date.parse("Thu Dec  4 10:00:30 2026") }));
  h.alive.add(pid);
  assert.equal(A.tell(h.sys, "tw4", "hello", { from: "x" }).did, "queued");
  assert.equal(h.resumes(f.session).length, 0);
  assert.equal(get("tw4").state, "asleep");
  assert.match(get("tw4").lastError, /outside Herdr \(pid 777\)/);
  assert.equal(store.waiting("tw4").length, 1);
  h.alive.delete(pid); // a recycled or dead pid does not count
  assert.equal(A.tell(h.sys, "tw4", "again", { from: "x" }).did, "woke");
  assert.equal(h.resumes(f.session).length, 1);
  A.forget(h.sys, "tw4");
});

test("a process that resumes it by id (pgrep) also counts", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "tw5", dir: root });
  const f = putToSleep(A, store, h, "tw5");
  h.pgrep = 4242;
  assert.deepEqual(TW.twinOf(h.sys, f.session), { pid: 4242 });
  h.pgrep = null;
  A.forget(h.sys, "tw5");
});

test("hire wake on one that is awake opens nothing", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "tw6", dir: root });
  assert.equal(A.wake(h.sys, "tw6"), f.terminal);
  assert.equal(get("tw6").state, "awake");
  assert.equal(Object.values(h.terminals).filter((x) => x.argv?.includes(f.session)).length, 1);
  A.forget(h.sys, "tw6");
});
