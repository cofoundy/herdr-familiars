// toolkit#375 fila 24 · Every other door that opens `--resume` (the bus, a panel, a person) goes through the engine for
// its sessions: `hire wake <name>` and `hire tell --from bus:<agent>` pass the twin guard, so a session the bus already
// resumed (`claude --dangerously-skip-permissions --resume <id>`) gets the message there, and `hire wake` never opens
// a second one. Reproduces the door of cofoundy-orchestrator scripts/bus.py (its `sesiones.py viva` guard) and
// sesiones.py go (REF and NOMBRE).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const P = await import("../../cli/plug.mjs");
const get = (n) => store.load().hires[n];
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");

test("the bus resumed the session itself: hire wake finds it and opens nothing", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "copilot", dir: root });
  const f = putToSleep(A, store, h, "copilot");
  const bus = h.external(["claude", "--dangerously-skip-permissions", "--resume", f.session]);
  assert.equal(A.wake(h.sys, "copilot"), bus);
  assert.equal(h.resumes(f.session).length, 1);
  assert.equal(get("copilot").terminal, bus);
  A.tick(h.sys);
  assert.equal(get("copilot").state, "awake");
  assert.equal(A.wake(h.sys, "copilot"), bus, "a second wake: still that one");
  assert.equal(h.resumes(f.session).length, 1);
  A.forget(h.sys, "copilot");
});

test("hire tell --from bus:<agent> to a sleeping hire: one wake, the text signed by the bus", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "secretary", dir: root });
  putToSleep(A, store, h, "secretary");
  P.tellQueued("secretary", "ring: the 17:00 meeting moved", { from: "bus:copilot", id: "bus-1" });
  P.tellQueued("secretary", "ring: the 17:00 meeting moved", { from: "bus:copilot", id: "bus-1" }); // the bus retries
  A.tick(h.sys);
  const f = get("secretary");
  assert.equal(h.resumes(f.session).length, 1);
  h.idle(f.terminal);
  A.tick(h.sys);
  assert.equal(h.calls.filter((c) => c[1] === "send").length, 1);
  assert.match(h.sent.at(-1)[1], /^📨 bus:copilot: ring: the 17:00 meeting moved/);
  A.forget(h.sys, "secretary");
});

test("hire wake from the CLI on a session running outside Herdr: refused, with the reason, and left asleep", () => {
  const h = herdrPlus();
  const session = "0000000a-aaaa-bbbb-cccc-000000000000";
  const f = P.adoptSession(h.sys, { name: "outside", session, dir: root, plain: true });
  // a live Claude with this session that Herdr doesn't know (this test's own pid stands in for it)
  fs.writeFileSync(path.join(process.env.HIRES_CLAUDE_SESSIONS, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: session, startedAt: Date.now() }));
  const env = { ...process.env, PATH: "/bin:/usr/bin" }; // ps, but no hc: nothing can be opened by accident
  const r = spawnSync(process.execPath, [CLI, "wake", f.name], { encoding: "utf8", env });
  fs.rmSync(path.join(process.env.HIRES_CLAUDE_SESSIONS, `${process.pid}.json`));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /already runs outside Herdr \(pid \d+\)/);
  assert.equal(get("outside").state, "asleep", "a refused wake leaves it as it was");
  A.forget(h.sys, "outside");
});
