// toolkit#375 fila 24 · The layers call the real CLI: `hire tell <n> --json -- <text>` (the bus) and `hire tell <n> --json`
// with the text on stdin (the toolkit's despertador). Both must store the text as is, even when it starts with a dash.
// The audit before the first real session found the text after `--` was dropped («nothing to say»).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "hires-tell-cli-"));
const env = { ...process.env, HIRES_HOME: home, HIRES_NO_DAEMON: "1" };
const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, input: input ?? "" });

test("tell after `--` and tell on stdin keep the text as is", () => {
  const a = run(["adopt", "bus-dest", "--plain", "--session", "s-tell-cli", "--dir", home, "--json", "--state", "asleep"]);
  assert.equal(a.status, 0, a.stderr);
  const t1 = run(["tell", "bus-dest", "--from", "bus:pame", "--json", "--", "--bus: tienes 2 mensaje(s)"]);
  assert.equal(t1.status, 0, t1.stderr);
  const t2 = run(["tell", "bus-dest", "--from", "despertador", "--id", "c1", "--json"], "línea 1\n-- línea 2 ❓");
  assert.equal(t2.status, 0, t2.stderr);
  const ls = JSON.parse(run(["ls", "--json"]).stdout);
  const texts = ls.hires.find((h) => h.name === "bus-dest").messages.map((m) => m.text);
  assert.ok(texts.some((t) => t.includes("--bus: tienes 2 mensaje(s)")), texts.join(" | "));
  assert.ok(texts.some((t) => t.includes("línea 1") && t.includes("-- línea 2 ❓")), texts.join(" | "));
});
