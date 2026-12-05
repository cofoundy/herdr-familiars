// toolkit#375 fila 3 · Tarjeta: a layer above (Cofoundy's toolkit) leaves extra lines in card/<name>.txt (who it
// listens to, on which channel, what is pending) and the card shows them under "waiting for".
// Reproduces cofoundy-toolkit herdr-app/sesiones/sesiones.py `tarjeta_datos` and the view of
// herdr-app/mods-src/dormida/reglas.js `vista` (TOPE = 6: the first five and «y N más»).
// Reopening a card for a sleeping hire that lost its tab (`tarjetas_reabrir`) is P5's `repair`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-card-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.HIRES_NO_DAEMON = "1";
const S = await import("../../cli/sleep.mjs");
const store = await import("../../cli/store.mjs");
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, "..", "..", "cli", "hire.mjs");

store.update((d) => { d.hires.pm = { name: "pm", session: "s-pm", state: "asleep", why: "the client", alarms: [], sleptAt: new Date().toISOString() }; });

test("no file, no lines: the card is the same as before", () => {
  assert.deepEqual(S.cardLines("pm"), { lines: [], more: 0 });
});

test("the lines of card/<name>.txt, blanks out, the first five and how many more", () => {
  const file = S.cardLinesFile("pm");
  assert.equal(file, path.join(process.env.HIRES_HOME, "card", "pm.txt"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "Ana · whatsapp · «the quote»\n\nLuis · email · «invoice»\n");
  assert.deepEqual(S.cardLines("pm"), { lines: ["Ana · whatsapp · «the quote»", "Luis · email · «invoice»"], more: 0 });
  fs.writeFileSync(file, Array.from({ length: 9 }, (_, i) => `person ${i}`).join("\n"));
  const c = S.cardLines("pm");
  assert.equal(c.lines.length, 5);
  assert.equal(c.more, 4);
});

test("hire card hands them to the card mod, which draws them under WAITING FOR", () => {
  fs.writeFileSync(S.cardLinesFile("pm"), "Ana · whatsapp · «the quote»\n");
  const r = spawnSync(process.execPath, [CLI, "card", "pm"], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.deepEqual(d.lines, ["Ana · whatsapp · «the quote»"]);
  assert.equal(d.moreLines, 0);
  assert.equal(d.why, "The client");
  const mod = fs.readFileSync(path.join(here, "..", "..", "mods", "hire-card", "main.js"), "utf8");
  const section = mod.slice(mod.indexOf('section("WAITING FOR"'), mod.indexOf('section("WAKES WHEN"'));
  assert.match(section, /lines\.map/, "the lines are drawn inside the WAITING FOR section");
  assert.match(section, /moreLines/);
});
