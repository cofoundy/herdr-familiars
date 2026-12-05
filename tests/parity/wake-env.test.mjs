// toolkit#375 fila 4 · Waking in its tab or its space, not focused, with the environment the layer gives:
// `tell --env K=V` travels with the message and is set on the wake it causes (in the argv: `hc run` doesn't pass the
// environment); a live one gets the message without it; `adopt --plain` resumes the session as itself; `adopt` works
// from outside the session (with --group); `place_cmd` names the space it wakes in. Reproduces cofoundy-toolkit
// sesiones.py hc_reabrir, reusar, abrir, de_su_sesion, login_shell, donde_en_app.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const P = await import("../../cli/plug.mjs");
const get = (n) => store.load().hires[n];
const SID = (n) => `0000000${n}-aaaa-bbbb-cccc-000000000000`;

test("tell --env: set on the wake that message causes, in the argv; never on a live one", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "env1", dir: root });
  putToSleep(A, store, h, "env1");
  P.tellQueued("env1", "hi", { from: "wsp", env: { SESIONES_EXC: "51999@s.whatsapp.net", MODE: "client" } });
  A.tick(h.sys);
  const f = get("env1");
  const argv = h.terminals[f.terminal].argv;
  const at = argv.indexOf("env");
  assert.ok(at > 0);
  assert.ok(argv.slice(at, argv.indexOf("claude")).includes("SESIONES_EXC=51999@s.whatsapp.net"));
  assert.ok(argv.slice(at, argv.indexOf("claude")).includes("MODE=client"));
  assert.ok(argv.indexOf("MODE=client") < argv.indexOf("claude"), "before claude, for env to set it");
  h.idle(f.terminal);
  A.tick(h.sys);
  const runs = h.calls.filter((c) => c[0] === "hc" && c[1] === "run").length;
  P.tellQueued("env1", "again", { env: { OTHER: "1" } });
  A.tick(h.sys);
  assert.equal(h.calls.filter((c) => c[0] === "hc" && c[1] === "run").length, runs, "awake: delivered, no new start");
  assert.match(h.sent.at(-1)[1], /again/);
  A.forget(h.sys, "env1");
});

test("adopt --plain from outside: asleep without a terminal; it wakes as itself, no identity, no HIRE_NAME", () => {
  const h = herdrPlus();
  const f = P.adoptSession(h.sys, { name: "cliente-x", session: SID(1), dir: root, group: "clientes", plain: true, flags: ["--model", "haiku"] });
  assert.equal(f.state, "asleep");
  assert.equal(f.group, "clientes");
  P.tellQueued("cliente-x", "Hola, ¿tienen stock?", { from: "wsp" });
  A.tick(h.sys);
  const g = get("cliente-x");
  const argv = h.terminals[g.terminal].argv;
  for (const no of ["--allowed-tools", "--append-system-prompt", "--name"]) assert.ok(!argv.includes(no), no);
  assert.ok(!argv.some((a) => String(a).startsWith("HIRE_NAME=")));
  assert.deepEqual(argv.slice(argv.indexOf("claude")), ["claude", "--resume", SID(1), "--model", "haiku"]);
  h.idle(g.terminal);
  A.tick(h.sys);
  assert.equal(h.sent.at(-1)[1], "Hola, ¿tienen stock?", "the text as it is: no «📨 from:», no note");
  A.forget(h.sys, "cliente-x");
});

test("adopt from outside with a live terminal: awake there, labelled with its session", () => {
  const h = herdrPlus();
  const t = h.external(["claude", "--resume", SID(2)]);
  const f = P.adoptSession(h.sys, { name: "live-one", session: SID(2), dir: root, terminal: t });
  assert.equal(f.state, "awake");
  assert.equal(f.terminal, t);
  assert.equal(h.labels[t]["hire.session"], SID(2));
  assert.throws(() => P.adoptSession(h.sys, { name: "again", session: SID(2), dir: root }), /already live-one/);
  A.forget(h.sys, "live-one");
});

test("place_cmd names the space it wakes in: found by name, or made with that name; never focused", () => {
  const h = herdrPlus();
  h.spaces.spAcme = { id: "spAcme", name: "Acme", tabs: {} };
  const script = path.join(root, "place.sh"); // the layer's command: it gets the hire's name and prints a space name
  fs.writeFileSync(script, 'case "$1" in acme-pm) echo acme ;; *) printf "Nuevo Cliente\\n" ;; esac\n');
  store.saveConfig({ place_cmd: `sh ${script}` });
  P.adoptSession(h.sys, { name: "acme-pm", session: SID(3), dir: root, plain: true });
  P.tellQueued("acme-pm", "hi", {});
  A.tick(h.sys);
  assert.equal(get("acme-pm").space, "spAcme", "the space called Acme (case ignored)");
  P.adoptSession(h.sys, { name: "nuevo", session: SID(4), dir: root, plain: true });
  P.tellQueued("nuevo", "hi", {});
  A.tick(h.sys);
  const sp = get("nuevo").space;
  assert.notEqual(sp, "spAcme");
  assert.equal(h.spaces[sp].name, "Nuevo Cliente", "made, with the name place_cmd gave");
  const run = h.calls.find((c) => c[1] === "run" && c.includes(SID(4)));
  assert.ok(run.includes("--bg") && run.includes("--no-notify"), "in the background, no focus");
  store.saveConfig({});
  A.forget(h.sys, "acme-pm"); A.forget(h.sys, "nuevo");
});

test("release: refused while it wakes (exit 3 in the CLI), else hands back its queue, terminal and card", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "rel", dir: root });
  const f = putToSleep(A, store, h, "rel");
  P.tellQueued("rel", "not yet delivered", { id: "q1" });
  store.update((d) => { d.hires.rel.state = "waking"; });
  assert.throws(() => P.release(h.sys, "rel"), P.Busy);
  store.update((d) => { d.hires.rel.state = "asleep"; });
  const r = P.release(h.sys, "rel");
  assert.deepEqual(r.queue.map((m) => m.id), ["q1"]);
  assert.deepEqual(r.card, f.card);
  assert.equal(get("rel"), undefined);
  assert.ok(h.panes[f.card.pane], "its card stays: the layer takes it from here");
});
