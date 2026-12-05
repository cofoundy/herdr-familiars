// toolkit#375 fila L2 — the buzz-acp pilot's «a request for approval with no answer from who approves in 24 h → one
// reminder in the same thread» (cofoundy-toolkit skills/buzz/scripts/agente_canal.py analizar, «recordatorio», PR #417)
// moves to the engine as an alarm on the external hire: the clock is the engine's (`hire alarm <h> --at +24h "…"`), it
// rings once on the daemon's pass at its time and never before, and goes through the hire's tell command like any
// message (HIRE_KIND=alarm, its text, its own HIRE_ID); refused, it waits and is tried again, never rung twice. What
// the reminder says and where it is posted stays with the layer and the agent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { herdr, harness } from "./external-fake.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-ext-alarm-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.HIRES_NO_DAEMON = "1";
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const X = await import("../../cli/external.mjs");

const H = 3_600_000;
function fresh(name) {
  for (const n of Object.keys(store.load().hires)) store.update((d) => { delete d.hires[n]; });
  const h = herdr();
  const a = harness(root, name);
  a.run();
  X.attach(h.sys, { name, dir: a.dir, config: a.config, status: a.status, tell: a.tell, where: "a chat bridge" });
  return { h, a };
}
const t0 = Date.now();
const at = (hours) => new Date(t0 + hours * H);

test("toolkit#375 fila L2: a 24 h reminder rings once at its time, through the external hire's tell command", () => {
  const { h, a } = fresh("seo");
  A.alarm("seo", new Date(t0 + 24 * H).toISOString(), "Melissa hasn't approved seo/post-1: remind her in the thread");
  A.tick(h.sys, at(1));
  A.tick(h.sys, at(23.9));
  assert.deepEqual(a.got(), [], "not before its time");
  A.tick(h.sys, at(24.01));
  const got = a.got();
  assert.equal(got.length, 1);
  const [kind, name, id, , text] = got[0].split("|");
  assert.deepEqual([kind, name], ["alarm", "seo"]);
  assert.ok(id, "its own HIRE_ID");
  assert.match(text, /remind her in the thread/);
  A.tick(h.sys, at(25));
  A.tick(h.sys, at(48));
  assert.equal(a.got().length, 1, "rung once");
  assert.equal(store.load().hires.seo.alarms.length, 0);
});

test("toolkit#375 fila L2: a reminder the tell command refuses waits and goes on the next pass, still once", () => {
  const { h, a } = fresh("seo");
  const ok = a.tell;
  store.update((d) => { d.hires.seo.external.tell = "echo 'relay down' >&2; exit 1"; });
  A.alarm("seo", new Date(t0 + 24 * H).toISOString(), "remind Melissa");
  A.tick(h.sys, at(24.01));
  assert.equal(store.waiting("seo").length, 1);
  assert.match(store.load().hires.seo.lastError, /relay down/);
  store.update((d) => { d.hires.seo.external.tell = ok; });
  A.tick(h.sys, at(24.2));
  assert.equal(store.waiting("seo").length, 0);
  assert.equal(a.got().length, 1);
  A.tick(h.sys, at(30));
  assert.equal(a.got().length, 1);
});
