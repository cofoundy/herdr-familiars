// toolkit#375 fila 14 · A meeting: `hire hold <h> --until T` keeps it awake (neither idle_sleep nor its own
// `hire sleep` put it to sleep before T), its alarms still ring (the prep and the joining are alarms the caller
// sets), and at T the hold ends, sleep comes back and `--then TEXT` is told once. Reproduces cofoundy-toolkit
// sesiones.py reuniones, en_curso, texto_paso, _sin_reunion, parse_hasta, ciclo_reuniones, reunion (the end seen by
// Recall and the meeting's texts are the layer's).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freshHome, herdrPlus } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const WT = await import("../../cli/waits.mjs");
const P = await import("../../cli/plug.mjs");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");
const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: "utf8", env: process.env });
const get = (n) => store.load().hires[n];
const later = (s) => new Date(Date.now() + s * 1000);

test("held: idle_sleep doesn't put it to sleep before T; at T the hold ends, `then` is told once, and idle sleep comes back", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "pm", dir: root });
  store.update((d) => { d.hires.pm.idle_sleep = 1; });
  const r = run("hold", "pm", "--until", "+1h", "--then", "The meeting is over: write the summary.", "--json");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hold.then, "The meeting is over: write the summary.");
  h.idle(f.terminal, 4);
  A.tick(h.sys, later(0)); A.tick(h.sys, later(30 * 60)); A.tick(h.sys, later(50 * 60));
  assert.equal(get("pm").state, "awake", "held for the meeting");
  assert.equal(get("pm").sleepsAt ?? null, null, "no countdown while held");
  assert.ok(P.lsView(get("pm")).hold);
  const log = A.tick(h.sys, later(61 * 60));
  assert.ok(log.some((l) => /pm: its hold ended/.test(l)));
  assert.equal(get("pm").hold, null);
  A.tick(h.sys, later(61 * 60 + 1));
  assert.match(h.sent.at(-1)[1], /The meeting is over: write the summary\./);
  const n = h.sent.length;
  A.tick(h.sys, later(62 * 60));
  assert.equal(h.sent.length, n, "told once");
  h.idle(f.terminal, 5);
  A.tick(h.sys, later(63 * 60)); A.tick(h.sys, later(65 * 60));
  assert.equal(get("pm").state, "asleep", "sleep is back after the meeting");
  A.forget(h.sys, "pm");
});

test("its own `hire sleep` during the hold waits for T; its alarms still ring (the prep)", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "pm2", dir: root });
  WT.hold("pm2", { until: "+2h" });
  A.alarm("pm2", "+30m", "prep: read the brief");
  h.idle(f.terminal, 1);
  A.tick(h.sys, later(31 * 60));
  assert.ok(h.sent.some(([, t]) => /prep: read the brief/.test(t)), "the alarm rang during the hold");
  process.env.HIRE_NAME = "pm2"; process.env.HC_TERMINAL_ID = f.terminal;
  try { A.sleepRequest(h.sys, { why: "done for now", now: true }); } finally { delete process.env.HIRE_NAME; delete process.env.HC_TERMINAL_ID; }
  h.idle(f.terminal, 2);
  const log = A.tick(h.sys, later(40 * 60));
  assert.equal(get("pm2").state, "falling");
  assert.ok(log.some((l) => /held awake until its hold ends/.test(l)));
  A.tick(h.sys, later(90 * 60));
  assert.equal(get("pm2").state, "falling", "still the meeting");
  A.tick(h.sys, later(2 * 3600 + 5));
  assert.equal(get("pm2").state, "asleep", "at T it falls asleep as it asked");
  A.forget(h.sys, "pm2");
});

test("--off ends it; a time that can't be read, or is past, is refused", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "pm3", dir: root });
  WT.hold("pm3", { until: "+1h" });
  assert.equal(JSON.parse(run("hold", "pm3", "--off", "--json").stdout).hold, null);
  assert.equal(get("pm3").hold, null);
  assert.equal(run("hold", "pm3", "--until", "someday").status, 1);
  assert.throws(() => WT.hold("pm3", { until: new Date(Date.now() - 60e3).toISOString() }), /later than now/);
  assert.equal(run("hold", "nobody", "--until", "+1h").status, 1);
  A.forget(h.sys, "pm3");
});
