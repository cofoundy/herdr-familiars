// toolkit#375 fila 1 · Dormir: an idle hire falls asleep by itself after `idle_sleep` minutes, the countdown starts
// again when someone writes, a `before_sleep` command has to pass (retried every 5 min), and a hire whose own agents
// still work does not sleep.
// Reproduces cofoundy-toolkit herdr-app/sesiones/sesiones.py: the countdown of `ciclo` (DUERME_S, `rec["seq"]`),
// `antes_de_dormir` + `closeout_check` (REINTENTO_CIERRE_S) and `hijos_trabajando`; tests it mirrors in
// tests/test_sesiones.py: test_cuenta_regresiva_se_reinicia_si_andre_escribe_y_cierra_a_los_10_min,
// test_no_se_duerme_si_closeout_no_pasa_y_lo_dice_en_el_titulo, test_working_borra_el_titulo_y_no_cuenta,
// test_hijos_trabajando_cuenta_un_claude_p_vivo.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeHerdr } from "../fake-herdr.mjs";
import { herdrPlus } from "./herdr-plus.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-sleep-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.HIRES_NO_DAEMON = "1";
const A = await import("../../cli/actions.mjs");
const S = await import("../../cli/sleep.mjs");
const store = await import("../../cli/store.mjs");
const attention = await import("../../cli/attention.mjs");
const { realSys } = await import("../../cli/herdr.mjs");

const get = (n) => store.load().hires[n];
const min = (t0, m) => new Date(t0.getTime() + m * 60e3);

/** The fake Herdr, plus: `hc ls` shows `parent` (as the real one does) and `env …` runs for real (before_sleep). */
function herdr() {
  const h = fakeHerdr();
  const fake = h.sys.exec;
  h.gates = 0;
  h.sys.exec = (cmd, args, opts) => {
    if (cmd === "env") { h.gates++; return realSys.exec(cmd, args, opts); }
    if (cmd === "hc" && args[0] === "ls") {
      h.calls.push([cmd, ...args]);
      return { code: 0, stderr: "", stdout: JSON.stringify({ terminals: Object.values(h.terminals).map(({ address, state, agent, status, turn, parent }) => ({ address, state, agent, status, turn, parent })) }) };
    }
    return fake(cmd, args, opts);
  };
  return h;
}

function born(h, name, extra = {}) {
  const f = A.create(h.sys, { name, dir: root });
  store.update((d) => Object.assign(d.hires[name], extra));
  Object.assign(h.terminals[f.terminal], { status: "idle", turn: 1 });
  return f;
}

test.afterEach(() => {
  store.saveConfig({});
  for (const n of Object.keys(store.load().hires)) A.forget(fakeHerdr().sys, n);
});

test("idle for idle_sleep minutes, it falls asleep; someone writing starts the countdown again", () => {
  const h = herdr();
  const f = born(h, "idler", { idle_sleep: 10 });
  const t0 = new Date();
  A.tick(h.sys, t0);
  assert.equal(get("idler").sleepsAt, min(t0, 10).toISOString(), "hire ls --json shows when it will sleep");
  A.tick(h.sys, min(t0, 6));
  assert.equal(get("idler").state, "awake");
  h.terminals[f.terminal].turn = 3; // the person wrote and the hire answered
  A.tick(h.sys, min(t0, 6));
  assert.equal(get("idler").sleepsAt, min(t0, 16).toISOString(), "from zero");
  A.tick(h.sys, min(t0, 15.9));
  assert.equal(get("idler").state, "awake");
  A.tick(h.sys, min(t0, 16.1));
  const z = get("idler");
  assert.equal(z.state, "asleep");
  assert.equal(z.sleptBy, "idle");
  assert.equal(z.sleepsAt, null);
  assert.equal(h.panes[z.card.pane].mod, "hire-card", "it leaves its card like any sleep");
  assert.equal(h.terminals[f.terminal], undefined);
});

test("working cancels the countdown; off by default; per hire beats global", () => {
  const h = herdr();
  const f = born(h, "busy");
  const t0 = new Date();
  A.tick(h.sys, t0);
  A.tick(h.sys, min(t0, 60 * 24));
  assert.equal(get("busy").state, "awake", "no idle_sleep, no nap");
  assert.equal(get("busy").sleepsAt ?? null, null);

  store.saveConfig({ idle_sleep: 5 });
  A.tick(h.sys, t0);
  assert.equal(get("busy").sleepsAt, min(t0, 5).toISOString(), "the global value");
  h.terminals[f.terminal].status = "working";
  A.tick(h.sys, min(t0, 6));
  assert.equal(get("busy").state, "awake");
  assert.equal(get("busy").sleepsAt, null, "working clears the countdown");

  store.update((d) => { d.hires.busy.idle_sleep = null; }); // off for this one, whatever the global says
  Object.assign(h.terminals[f.terminal], { status: "idle", turn: 4 });
  A.tick(h.sys, min(t0, 7));
  A.tick(h.sys, min(t0, 60));
  assert.equal(get("busy").state, "awake");
});

test("a message on its way cancels the countdown", () => {
  const h = herdr();
  const f = born(h, "mail", { idle_sleep: 1 });
  const t0 = new Date();
  A.tick(h.sys, t0);
  h.terminals[f.terminal].status = "working";
  A.tell(h.sys, "mail", "one more thing", { from: "ana" });
  A.tick(h.sys, min(t0, 2));
  assert.equal(get("mail").state, "awake");
  assert.equal(get("mail").sleepsAt, null);
});

test("before_sleep must pass: if not it stays awake with its output in lastError, and it is asked again in 5 min", () => {
  const h = herdr();
  const ok = path.join(root, "receipt");
  fs.rmSync(ok, { force: true });
  store.saveConfig({ before_sleep: `echo "$HIRE_NAME_OF $HIRE_SESSION" > "${root}/who"; test -f "${ok}" || { echo "✗ no receipt yet" >&2; exit 1; }` });
  const f = born(h, "gated", { idle_sleep: 10 });
  const t0 = new Date();
  A.tick(h.sys, t0);
  const log = A.tick(h.sys, min(t0, 10.1));
  assert.equal(get("gated").state, "awake");
  assert.match(get("gated").lastError, /before_sleep said no: .*no receipt yet/);
  assert.ok(log.some((l) => /stays awake/.test(l)));
  assert.equal(fs.readFileSync(path.join(root, "who"), "utf8").trim(), `gated ${f.session}`, "the command knows which hire");
  assert.equal(h.gates, 1);
  A.tick(h.sys, min(t0, 12));
  assert.equal(h.gates, 1, "not asked again before 5 min");
  fs.writeFileSync(ok, "");
  A.tick(h.sys, min(t0, 15.2));
  assert.equal(h.gates, 2);
  assert.equal(get("gated").state, "asleep");
  assert.equal(get("gated").lastError, null);
});

test("hire sleep asks before_sleep first: if it says no, the hire stays awake and is told why", () => {
  const h = herdr();
  store.saveConfig({ before_sleep: "echo 'commit your work first'; exit 3" });
  const f = born(h, "asker");
  process.env.HIRE_NAME = "asker"; process.env.HC_TERMINAL_ID = f.terminal;
  try {
    assert.throws(() => A.sleepRequest(h.sys, { why: "the review" }), /not asleep yet, before_sleep said no: commit your work first/);
  } finally { delete process.env.HIRE_NAME; delete process.env.HC_TERMINAL_ID; }
  assert.equal(get("asker").state, "awake");
  assert.match(get("asker").lastError, /commit your work first/);
});

test("its own agents still working: no sleep (idle or asked) until they finish", () => {
  const h = herdr();
  const f = born(h, "lead", { idle_sleep: 10 });
  h.terminals.k1 = { address: "k1", state: "live", agent: "claude-code", status: "working", turn: 0, parent: f.terminal };
  const t0 = new Date();
  A.tick(h.sys, t0);
  A.tick(h.sys, min(t0, 11));
  assert.equal(get("lead").state, "awake");
  assert.match(get("lead").lastError, /1 agent of its own still working \(k1\)/);
  h.terminals.k1.status = "done";
  A.tick(h.sys, min(t0, 11.1));
  assert.equal(get("lead").state, "asleep", "no 5-min wait: only before_sleep waits");

  const g = born(h, "lead2");
  h.terminals.k2 = { address: "k2", state: "live", agent: "claude", turn: 0, parent: g.terminal }; // a `claude -p`: no status
  process.env.HIRE_NAME = "lead2"; process.env.HC_TERMINAL_ID = g.terminal;
  try { A.sleepRequest(h.sys, {}); } finally { delete process.env.HIRE_NAME; delete process.env.HC_TERMINAL_ID; }
  A.tick(h.sys); A.tick(h.sys); A.tick(h.sys);
  assert.equal(get("lead2").state, "falling", "waits for k2");
  assert.match(get("lead2").lastError, /waits for its agents: k2/);
  delete h.terminals.k2;
  A.tick(h.sys);
  assert.equal(get("lead2").state, "asleep");
});

test("childrenWorking: busy children of this terminal, a claude -p counts, a done one or a shell does not", () => {
  const terms = [{ address: "t8", parent: "t7", state: "live", agent: "claude" },
    { address: "t9", parent: "t7", state: "live", agent: "claude-code", status: "done" },
    { address: "t10", parent: "t7", state: "live", agent: "zsh" },
    { address: "t11", parent: "t7", state: "live", agent: "claude-code", status: "blocked" },
    { address: "t12", parent: "t1", state: "live", agent: "claude-code", status: "working" }];
  assert.deepEqual(S.childrenWorking("t7", terms), ["t8", "t11"]);
});

test("before_sleep says «te_toca: …»: the hire needs its person (❓ as attention marks it), kept until the person writes", () => {
  const h = herdrPlus();
  const inner = h.sys.exec;
  h.sys.exec = (cmd, args, opts) => (cmd === "env" ? realSys.exec(cmd, args, opts) : inner(cmd, args, opts));
  store.saveConfig({ before_sleep: 'echo "closeout: 1 pending"; echo "te_toca: sign the quote for Ana"; exit 1' });
  const f = born(h, "asker", { idle_sleep: 10 });
  const t0 = new Date();
  A.tick(h.sys, t0);
  A.tick(h.sys, min(t0, 11));
  const x = get("asker");
  assert.equal(x.state, "awake");
  assert.equal(x.needsYou, "sign the quote for Ana");
  const rec = store.load().attention.needs[f.terminal];
  assert.equal(rec.question, "sign the quote for Ana");
  assert.equal(rec.name, "asker");
  assert.ok(h.calls.some((c) => c[0] === "herdr-app" && c[1] === "do" && c[2] === "tab.rename" && c.some((a) => String(a).startsWith("❓ asker · sign the quote"))), "its tab carries the sign");
  attention.tick(h.sys, min(t0, 12), { force: true });
  assert.equal(get("asker").needsYou, "sign the quote for Ana", "its transcript doesn't ask: the gate's ask stays");
  Object.assign(h.terminals[f.terminal], { turn: 2 }); // its person wrote
  attention.tick(h.sys, min(t0, 13), { force: true });
  assert.equal(get("asker").needsYou, null);
  assert.equal(store.load().attention.needs[f.terminal], undefined);
});

test("a gate line that is not «te_toca:» stays only in lastError", () => {
  assert.equal(S.needsLine(["closeout: 2 pending", "te_toca: call Luis"]), "call Luis");
  assert.equal(S.needsLine(["closeout: 2 pending", "said te_toca: no"]), null);
});
