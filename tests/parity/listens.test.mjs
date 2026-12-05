// toolkit#375 fila 15 · Listens: `hire listen <h> --from X` (one owner per sender, a reason, an end date, --take,
// --id), `hire drop`, `hire ls --listens` (every box, by sender), the daemon's prune, and `hire event --from X` that
// finds this box's listen and tells its hire. They live in one append-only file shared by the boxes
// (`listens_file`, rows {op, id, hire, host, from, why, until, hours, ts}, folded in ts order: a merge=union of two
// boxes agrees on the later owner), and `after_write` runs after each write. Reproduces cofoundy-toolkit sesiones.py
// listen, drop, escuchas, por_persona, podar, podar_aqui, revisar, _registrar_base, emit, fold, new_id, find.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const LS = await import("../../cli/listens.mjs");
const P = await import("../../cli/plug.mjs");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");
const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: "utf8", env: process.env });
const get = (n) => store.load().hires[n];
const file = () => LS.file();
const lines = () => fs.readFileSync(file(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const reset = () => { store.saveConfig({ machine: "mac" }); fs.rmSync(file(), { force: true }); for (const n of Object.keys(store.load().hires)) store.update((d) => { delete d.hires[n]; }); };
const until = (ms) => new Promise((r, j) => { const t0 = Date.now(); const go = () => { try { r(ms()); } catch (e) { if (Date.now() - t0 > 3000) j(e); else setTimeout(go, 50); } }; go(); });

test("listen writes one row {op,id,hire,host,from,why,until,hours,ts} to the shared file (21 days by default) and runs after_write", async () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  const mark = path.join(root, "synced.txt");
  store.saveConfig({ machine: "mac", after_write: `echo "$HIRE_LISTENS_FILE" >> ${mark}` });
  const r = run("listen", "pm", "--from", "wsp:51987", "--why", "the quote", "--hours", "L-V 09:00-20:00 America/Lima", "--json");
  assert.equal(r.status, 0, r.stderr);
  const l = JSON.parse(r.stdout);
  assert.equal(l.state, "registered");
  assert.equal(file(), path.join(process.env.HIRES_HOME, "listens.jsonl"), "default: in the store's home");
  const [row] = lines();
  assert.deepEqual(Object.keys(row).filter((k) => k !== "by").sort(), ["from", "hire", "host", "hours", "id", "op", "ts", "until", "why"]);
  assert.deepEqual([row.op, row.hire, row.host, row.from, row.why, row.hours], ["add", "pm", "mac", "wsp:51987", "the quote", "L-V 09:00-20:00 America/Lima"]);
  const days = (Date.parse(row.until) - Date.parse(row.ts)) / 86400e3;
  assert.ok(days > 20.9 && days < 21.1, `until in 21 days (got ${days})`);
  assert.equal((await until(() => { const s = fs.readFileSync(mark, "utf8"); if (!s) throw new Error("not yet"); return s; })).trim(), file());
  store.saveConfig({ machine: "mac", listens_file: path.join(root, "tasks", "listens.jsonl") });
  assert.equal(LS.file(), path.join(root, "tasks", "listens.jsonl"), "config listens_file moves it (the layer: ~/tasks/listens.jsonl)");
  A.forget(h.sys, "pm");
});

test("one owner per sender: another hire gets exit 3 without --take; --take moves it; the same hire renews; --id is idempotent", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  A.create(h.sys, { name: "ops", dir: root });
  LS.listen("pm", { from: "ana@acme.com", why: "the contract" });
  const busy = run("listen", "ops", "--from", "ana@acme.com", "--json");
  assert.equal(busy.status, 3);
  assert.deepEqual(JSON.parse(busy.stdout).taken, { hire: "pm", host: "mac", id: lines()[0].id });
  assert.equal(lines().length, 1, "nothing written");
  const again = LS.listen("pm", { from: "ana@acme.com", why: "the invoice", until: "+3d" });
  assert.equal(again.state, "renewed");
  assert.equal(lines().at(-1).op, "update", "a renewal is an update, not a second listen");
  assert.equal(LS.open().filter((l) => l.from === "ana@acme.com").length, 1);
  const took = LS.listen("ops", { from: "ana@acme.com", why: "handover", take: true });
  assert.deepEqual([took.state, took.replaced.hire], ["taken", "pm"]);
  assert.deepEqual(LS.open().map((l) => [l.hire, l.from]), [["ops", "ana@acme.com"]], "the old owner no longer listens");
  const a = LS.listen("pm", { from: "bob", id: "lead-77" });
  const b = LS.listen("pm", { from: "bob", id: "lead-77" });
  assert.deepEqual([a.id, b.state], ["lead-77", "duplicate"]);
  assert.equal(run("listen", "pm", "--from", "x", "--hours", "L-V 9-18").status, 1, "unreadable hours: refused");
  assert.equal(run("listen", "nobody", "--from", "x").status, 1);
  A.forget(h.sys, "pm"); A.forget(h.sys, "ops");
});

test("drop by --from or --id; one it doesn't have says what it listens to", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  const l1 = LS.listen("pm", { from: "ana" });
  LS.listen("pm", { from: "bob" });
  const r = JSON.parse(run("drop", "pm", "--from", "ana", "--json").stdout);
  assert.deepEqual(r.dropped, [l1.id]);
  assert.equal(lines().at(-1).op, "drop");
  const no = run("drop", "pm", "--from", "carla");
  assert.equal(no.status, 1); assert.match(no.stderr, /it listens to: bob/);
  const l2 = LS.open()[0];
  assert.equal(run("drop", "pm", "--id", l2.id).status, 0);
  assert.equal(LS.open().length, 0);
  A.forget(h.sys, "pm");
});

test("every box in ls --listens (host, here), grouped by sender; two boxes' rows merged out of order agree on the later owner", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  LS.listen("pm", { from: "ana", why: "quote" });
  const t = (s) => new Date(Date.now() + s * 1000).toISOString();
  // the Arch's rows arrive by sync, interleaved (merge=union keeps both sides' lines, in any order)
  fs.appendFileSync(file(), [
    { op: "add", id: "larch2", hire: "copilot", host: "arch", from: "carla", why: "standup", until: t(86400), hours: null, ts: t(2) },
    { op: "add", id: "larch1", hire: "seo", host: "arch", from: "ana", why: "the audit", until: t(86400), hours: null, ts: t(1) },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const j = JSON.parse(run("ls", "--listens", "--json").stdout);
  assert.equal(j.host, "mac");
  const by = Object.fromEntries(j.listens.map((l) => [l.from, l]));
  assert.deepEqual([by.ana.hire, by.ana.host, by.ana.here], ["seo", "arch", false], "the later add for ana (the Arch's) owns it");
  assert.equal(by.carla.hire, "copilot");
  assert.equal(j.listens.length, 2);
  LS.listen("pm", { from: "dave" });
  const g = JSON.parse(run("ls", "--listens", "--by-from", "--json").stdout).listens;
  assert.deepEqual(g.map((x) => [x.from, x.hires]), [["ana", ["seo@arch"]], ["carla", ["copilot@arch"]], ["dave", ["pm@mac"]]]);
  assert.match(run("ls", "--listens").stdout, /dave\s+→ pm/);
  LS.drop("pm", { from: "dave" });
  assert.equal(JSON.parse(run("ls", "--listens", "--json").stdout).listens.some((l) => l.from === "dave"), false);
  const ended = JSON.parse(run("ls", "--listens", "--ended", "--json").stdout).listens;
  assert.deepEqual(Object.fromEntries(ended.map((l) => [l.id, l.status])), { [ended.find((l) => l.from === "dave").id]: "dropped", larch1: "open", larch2: "open", [ended.find((l) => l.hire === "pm" && l.from === "ana").id]: "replaced" },
    "--ended: what the layer needs to know a listen ended, not just that it isn't there");
  A.forget(h.sys, "pm");
});

test("event goes to this box's listen (it wakes an asleep hire); another box's: exit 4 with where; nobody: exit 1", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  putToSleep(A, store, h, "pm");
  LS.listen("pm", { from: "wsp:51987", why: "the quote" });
  const r = P.event({ from: "wsp:51987", text: "¿y la cotización?", id: "msg-1" });
  assert.deepEqual([r.hire, r.queued, r.after, r.id], ["pm", true, null, "msg-1"]);
  const [m] = store.waiting("pm");
  assert.deepEqual([m.from, m.listen], ["wsp:51987", r.listen]);
  assert.equal(P.event({ from: "wsp:51987", text: "¿y la cotización?", id: "msg-1" }).duplicate, true, "a retried event adds nothing");
  A.tick(h.sys);
  assert.equal(get("pm").state, "waking", "the event woke it");
  fs.appendFileSync(file(), JSON.stringify({ op: "add", id: "la", hire: "seo", host: "arch", from: "bob", ts: new Date().toISOString() }) + "\n");
  const far = run("event", "--from", "bob", "--json", "--", "hola");
  assert.equal(far.status, 4);
  assert.deepEqual(JSON.parse(far.stdout).elsewhere, [{ hire: "seo", host: "arch", id: "la" }]);
  assert.equal(run("event", "--from", "nadie", "--", "hola").status, 1);
  A.forget(h.sys, "pm");
});

test("event from a layer: the text on stdin as is (it may start with a dash) and its --env go with the message", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  putToSleep(A, store, h, "pm");
  LS.listen("pm", { from: "wsp:51987" });
  const r = spawnSync(process.execPath, [CLI, "event", "--from", "wsp:51987", "--id", "m-9", "--env", "COFOUNDY_DESPERTADA=1", "--json"],
    { encoding: "utf8", env: process.env, input: "--no soy un flag\nsegunda línea" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hire, "pm");
  const [m] = store.waiting("pm");
  assert.equal(m.text, "--no soy un flag\nsegunda línea");
  assert.deepEqual(m.env, { COFOUNDY_DESPERTADA: "1" });
  A.forget(h.sys, "pm");
});

test("the daemon prunes this box's listens past their end, unless their hire is awake; an ended one no longer listens", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "asleep1", dir: root });
  A.create(h.sys, { name: "awake1", dir: root });
  putToSleep(A, store, h, "asleep1");
  LS.listen("asleep1", { from: "ana", until: "+1h" });
  LS.listen("awake1", { from: "bob", until: "+1h" });
  fs.appendFileSync(file(), JSON.stringify({ op: "add", id: "lx", hire: "other", host: "arch", from: "carla", until: new Date(Date.now() + 60e3).toISOString(), ts: new Date().toISOString() }) + "\n");
  const later = new Date(Date.now() + 2 * 3600e3);
  const log = A.tick(h.sys, later);
  assert.ok(log.some((l) => /asleep1: no longer listens to ana/.test(l)), log.join("\n"));
  const all = LS.fold(LS.rows());
  const st = Object.fromEntries(Object.values(all).map((l) => [l.from, [l.status, l.reason ?? null]]));
  assert.deepEqual(st.ana, ["dropped", "expired"]);
  assert.deepEqual(st.bob, ["open", null], "its hire is awake: kept until it sleeps");
  assert.deepEqual(st.carla, ["open", null], "another box's: that box prunes it");
  assert.equal(P.event({ from: "bob", text: "x", now: later }).listened, false, "past its end it no longer listens");
  A.forget(h.sys, "asleep1"); A.forget(h.sys, "awake1");
});

test("ls --json shows a hire's own listens (what closeout reviews: reason, end, hours)", () => {
  reset();
  const h = herdrPlus();
  A.create(h.sys, { name: "pm", dir: root });
  LS.listen("pm", { from: "ana", why: "the quote", hours: "L-V 09:00-18:00 America/Lima" });
  const v = P.lsView(get("pm"));
  assert.deepEqual(v.listens.map((l) => [l.from, l.why, l.hours, l.here, l.expired]), [["ana", "the quote", "L-V 09:00-18:00 America/Lima", true, false]]);
  A.forget(h.sys, "pm");
});
