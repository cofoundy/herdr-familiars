// toolkit#375 fila 20 · Historial: `hire history <name> [--turns N]` reads a hire's last turns from its Claude Code
// transcript (~/.claude/projects/*/<session>.jsonl): text only, no tools, no meta, no <tags>, cut at 400 chars.
// Reproduces cofoundy-toolkit herdr-app/sesiones/sesiones.py `ultimos_turnos` and `render_conversacion` (the test it
// mirrors: test_historial_sin_captura_cae_a_la_conversacion_y_lo_dice). Its screen is `hire screen` (already in main).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-history-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.HIRES_NO_DAEMON = "1";
const S = await import("../../cli/sleep.mjs");
const store = await import("../../cli/store.mjs");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");

const row = (type, content, extra = {}) => JSON.stringify({ type, message: { role: type, content }, timestamp: extra.at ?? "2026-12-04T19:00:00.000Z", ...extra });
function transcript(project, session, rows, mtime) {
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", project, `${session}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.join("\n") + "\n");
  if (mtime) fs.utimesSync(file, mtime, mtime);
  return file;
}

transcript("-old", "s-scout", [row("user", "from an old copy")], new Date(Date.now() - 3600e3));
transcript("-code-app", "s-scout", [
  "{half a line cut by the tail",
  row("user", "how is CI?", { at: "2026-12-04T18:00:00.000Z" }),
  row("assistant", [{ type: "text", text: "Checking." }, { type: "tool_use", name: "Bash", input: {} }]),
  row("user", [{ type: "tool_result", content: "ok" }]),
  row("user", "<command-name>/clear</command-name>"),
  row("user", "meta stuff", { isMeta: true }),
  row("system", "not a turn"),
  row("assistant", [{ type: "text", text: "x".repeat(500) }]),
  row("user", '<hc from="t9 hire-daemon">📨 ana: thanks</hc>'),
  row("assistant", "Green on main.", { at: "2026-12-04T19:05:00.000Z" }),
]);
store.update((d) => { d.hires.scout = { name: "scout", session: "s-scout", state: "asleep", alarms: [] }; });

test("the last turns with text, oldest first, from the newest copy of the transcript", () => {
  const turns = S.lastTurns("s-scout");
  assert.deepEqual(turns.map((t) => t.who), ["you", "claude", "claude", "you", "claude"]);
  assert.equal(turns[0].text, "how is CI?");
  assert.equal(turns[1].text, "Checking.");
  assert.equal(turns[2].text.length, 400);
  assert.ok(turns[2].text.endsWith("…"));
  assert.equal(S.lastTurns("s-scout", { n: 2 }).map((t) => t.text).join("|"), "📨 ana: thanks|Green on main.");
  assert.equal(S.lastTurns("s-scout", { width: 0 })[2].text.length, 500);
  assert.deepEqual(S.lastTurns("nobody"), []);
});

test("a short conversation after a big opening keeps its first turn; a line typed by hc send counts", () => {
  const big = row("user", [{ type: "tool_result", content: "y".repeat(700_000) }]); // context a fresh session opens with
  transcript("-big", "s-big", [big, row("user", "first prompt"), row("assistant", "hello")]);
  assert.deepEqual(S.lastTurns("s-big").map((t) => t.text), ["first prompt", "hello"]);
});

test("hire history prints them; --turns, --json", () => {
  const run = (...a) => spawnSync(process.execPath, [CLI, "history", ...a], { encoding: "utf8", env: process.env });
  const r = run("scout", "--turns", "2");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "▶ you  2026-12-04 19:00\n📨 ana: thanks\n\n● claude  2026-12-04 19:05\nGreen on main.\n");
  const j = JSON.parse(run("scout", "--json").stdout);
  assert.equal(j.turns.length, 5);
  assert.equal(j.session, "s-scout");
  assert.equal(run("ghost").status, 1);
});
