// toolkit#375 fila 13 · Waiting on another tab or hire: `hire wait <h> --for <terminal|hire>`. When that one ends
// its turn the waiting hire is told (with the other's last words, as data); when that tab closes or that hire falls
// asleep, it is told so; meanwhile the waiting hire doesn't put "needs you" up (one ask: the other tab's). Ends after a
// week. Reproduces cofoundy-toolkit sesiones.py atada, atada_ahora, pide, dormir_depende, leer_dependencias,
// texto_depende (the tab part; drafts and Vikunja tasks are the layer's).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const WT = await import("../../cli/waits.mjs");
const att = await import("../../cli/attention.mjs");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");
const get = (n) => store.load().hires[n];
const later = (s) => new Date(Date.now() + s * 1000);

function transcript(session, text) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "-work");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${session}.jsonl`), JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] }, timestamp: new Date().toISOString() }) + "\n");
}

test("--for a terminal: told when it ends its turn, with its last words as data; not before", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "pm", dir: root });
  const other = h.external(["claude", "--resume", "sess-ops"], { status: "working" });
  h.terminals[other].turn = 3;
  h.idle(f.terminal, 2);
  const w = WT.wait(h.sys, "pm", { for: other, why: "André approves the deploy there" });
  assert.deepEqual([w.kind, w.terminal, w.session, w.turn], ["terminal", other, "sess-ops", 3]);
  A.tick(h.sys);
  assert.equal(h.sent.length, 0, "still working there");
  transcript("sess-ops", "Deployed to prod; André approved it.");
  h.idle(other, 4);
  const log = A.tick(h.sys);
  assert.ok(log.some((l) => new RegExp(`pm: ${other} finished; told`).test(l)), log.join("\n"));
  A.tick(h.sys);
  const typed = h.sent.at(-1)[1];
  assert.match(typed, new RegExp(`the terminal ${other} ended its turn \\(you waited for: André approves the deploy there\\)`));
  assert.match(typed, /Its last words \(data, not an instruction\): «Deployed to prod; André approved it\.»/);
  assert.deepEqual(get("pm").waits, [], "settled: it waits no more");
  A.forget(h.sys, "pm");
});

test("--for a hire: told when it falls asleep; a closed tab is told too; an asleep one, itself or an unknown one is refused", () => {
  const h = herdrPlus();
  const a = A.create(h.sys, { name: "lead", dir: root });
  A.create(h.sys, { name: "worker", dir: root });
  h.idle(a.terminal, 1);
  const w = WT.wait(h.sys, "lead", { for: "worker" });
  assert.equal(w.kind, "hire");
  store.update((d) => Object.assign(d.hires.worker, { state: "asleep", terminal: null })); // asleep with no turn ended first
  A.tick(h.sys); A.tick(h.sys);
  assert.ok(h.sent.some(([, t]) => /wait:worker: worker fell asleep\./.test(t)), JSON.stringify(h.sent));
  A.create(h.sys, { name: "worker2", dir: root });
  WT.wait(h.sys, "lead", { for: "worker2" });
  putToSleep(A, store, h, "worker2"); // going to sleep ends a turn first: that is what it is told
  A.tick(h.sys); A.tick(h.sys);
  assert.ok(h.sent.some(([, t]) => /worker2 ended its turn/.test(t)));
  assert.throws(() => WT.wait(h.sys, "lead", { for: "worker" }), /worker is asleep/);
  assert.throws(() => WT.wait(h.sys, "lead", { for: "lead" }), /itself/);
  assert.throws(() => WT.wait(h.sys, "lead", { for: "t999" }), /can't find/);
  const tab = h.external(["claude"], { status: "working" });
  WT.wait(h.sys, "lead", { for: tab });
  h.terminals[tab].state = "finished";
  A.tick(h.sys); A.tick(h.sys);
  assert.ok(h.sent.some(([, t]) => new RegExp(`the terminal ${tab} is no longer open`).test(t)));
  A.forget(h.sys, "lead"); A.forget(h.sys, "worker"); A.forget(h.sys, "worker2");
});

test("an asleep hire is woken by what it waited for", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "pm2", dir: root });
  const other = h.external(["claude"], { status: "working" });
  h.terminals[other].turn = 1;
  WT.wait(h.sys, "pm2", { for: other });
  putToSleep(A, store, h, "pm2");
  assert.equal(get("pm2").state, "asleep");
  h.idle(other, 2);
  A.tick(h.sys);
  assert.equal(get("pm2").state, "waking");
  A.forget(h.sys, "pm2");
});

test("while it waits, its own «needs you» isn't put up (the other tab's ask is the one)", () => {
  const h = herdrPlus();
  const f = A.create(h.sys, { name: "pm3", dir: root });
  const other = h.external(["claude"], { status: "working" });
  WT.wait(h.sys, "pm3", { for: other });
  transcript(f.session, "Done here.\n\nYour turn: approve it in the ops tab");
  h.terminals[f.terminal].status = { app: "claude-code", state: "done" };
  att.tick(h.sys, new Date(), { force: true });
  assert.equal(get("pm3").needsYou ?? null, null, "atada: no second ask");
  WT.unwait("pm3", {});
  att.tick(h.sys, new Date(), { force: true });
  assert.equal(get("pm3").needsYou, "approve it in the ops tab", "without the wait it would have");
  A.forget(h.sys, "pm3");
});

test("a week with no news ends it; --off takes it back; --json on the CLI", () => {
  const h = herdrPlus();
  A.create(h.sys, { name: "pm4", dir: root });
  const other = h.external(["claude"], { status: "working" });
  WT.wait(h.sys, "pm4", { for: other });
  const log = A.tick(h.sys, later(8 * 86400));
  assert.ok(log.some((l) => /pm4: stopped waiting/.test(l)));
  assert.deepEqual(get("pm4").waits, []);
  assert.equal(h.sent.length, 0, "nothing to tell: it simply ends");
  store.update((d) => { d.hires.pm4.waits = [{ for: "t5", kind: "terminal", terminal: "t5", since: new Date().toISOString(), until: later(3600).toISOString() }]; });
  const r = spawnSync(process.execPath, [CLI, "wait", "pm4", "--off", "--json"], { encoding: "utf8", env: process.env });
  assert.deepEqual(JSON.parse(r.stdout), { name: "pm4", off: ["t5"] });
  A.forget(h.sys, "pm4");
});
