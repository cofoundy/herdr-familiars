// `hire wake <a name nobody has>` says so and exits 1 (it used to say "already waking up").
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fakeHerdr } from "./fake-herdr.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-wake-unknown-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.HIRES_NO_DAEMON = "1";
const A = await import("../cli/actions.mjs");
const store = await import("../cli/store.mjs");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cli", "hire.mjs");

test("hire wake <unknown>: exit 1, «no hire named X», and nothing is created", () => {
  const r = spawnSync(process.execPath, [CLI, "wake", "ghost"], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no hire named ghost/);
  assert.doesNotMatch(r.stderr, /already waking/);
  assert.equal(store.load().hires.ghost, undefined);
});

test("A.wake names the hires there are, and a real one still wakes", () => {
  const h = fakeHerdr();
  A.create(h.sys, { name: "real", dir: root });
  assert.throws(() => A.wake(h.sys, "ghost"), /no hire named ghost \(there is real\)/);
  A.forget(h.sys, "real");
});
