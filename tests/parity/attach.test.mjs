// toolkit#375 fila 25 — an agent that lives outside Herdr (a chat bridge such as buzz-acp, a service) is seen and handled
// as its hire: its own space with its card, its face, its state, and one incarnation only. Herdr never opens it in a
// terminal: waking runs its start command, a message or an alarm goes through its tell command, the daemon never puts it
// to sleep nor calls it ended, and a Herdr terminal that resumes its session is reported as a twin. No toolkit function
// to port (paridad.toml: toolkit = []): the requirement is André's (2026-12-04 19:07) and the design is
// cofoundy core/docs/research/2026-12-04_motor-unico/e4-fila25-pm-pass.md. The harness is played by real `sh` commands
// over files in a temp folder; its transcripts have the shape buzz-acp leaves (entrypoint "sdk-cli", own config dir).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { attentionHerdr } from "./attention-fake.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-attach-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.HIRES_NO_DAEMON = "1";
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const X = await import("../../cli/external.mjs");
const att = await import("../../cli/attention.mjs");
const keys = await import("../../mods/hire-card/keys.js");
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "hire.mjs");

const get = (n) => store.load().hires[n];
let clock = Date.now();
const later = (s = 15) => new Date((clock += s * 1000));

/** The fake Herdr, plus what attach needs: space.new / tab.new with a mod, and the agent's commands run by a real sh. */
function herdr() {
  const h = attentionHerdr();
  const base = h.sys.exec;
  let n = 0;
  h.ran = [];
  h.sys = {
    ...h.sys,
    exec(cmd, args, opts) {
      if (cmd === "env") { // the agent's own commands: really run, in a temp folder
        h.ran.push(args.at(-1));
        const r = spawnSync(cmd, args, { encoding: "utf8" });
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      }
      if (cmd === "herdr-app" && args[0] === "do" && (args[1] === "space.new" || args[1] === "tab.new")) {
        h.calls.push([cmd, ...args]);
        const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
        if (args[1] === "space.new") { // a space starts with a shell in its first tab
          const space = `sp-ext${++n}`, tab = `tb-ext${n}`, t = `t-shell${n}`, pane = `p-shell${n}`;
          h.terminals[t] = { address: t, state: "live", agent: null, status: null, turn: 0, argv: ["zsh"], foreground: { argv: ["zsh"] } };
          h.panes[pane] = { pane, terminal: t, space, tab };
          h.spaces[space] = { id: space, name: flag("name"), tabs: { [tab]: { id: tab, name: tab } } };
          return { code: 0, stdout: JSON.stringify({ space, tab, terminal: t }), stderr: "" };
        }
        const space = flag("space"), tab = `tb-card${++n}`, pane = `p-card${n}`;
        h.spaces[space].tabs[tab] = { id: tab, name: flag("name") };
        h.panes[pane] = { pane, mod: flag("mod"), props: JSON.parse(flag("props")), space, tab };
        return { code: 0, stdout: JSON.stringify({ space, tab, pane }), stderr: "" };
      }
      const r = base(cmd, args, opts);
      if (cmd === "hc" && args[0] === "rm") { // as Herdr does, a tab left with no pane closes
        for (const sp of Object.values(h.spaces)) for (const id of Object.keys(sp.tabs)) if (!Object.values(h.panes).some((p) => p.tab === id)) delete sp.tabs[id];
      }
      return r;
    },
  };
  return h;
}

/** A harness on disk: its folder, its own Claude config, and sh commands over a "running" flag and an inbox. */
function harness(name) {
  const home = fs.mkdtempSync(path.join(root, `${name}-`));
  const dir = path.join(home, "work"), config = path.join(home, "claude");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(config, "projects", X.projectKey(dir)), { recursive: true });
  const flag = path.join(home, "running"), inbox = path.join(home, "inbox");
  return {
    dir, config, flag, inbox,
    status: `test -f '${flag}'`, start: `touch '${flag}'`, stop: `rm -f '${flag}'`,
    tell: `printf '%s|%s|%s\\n' "$HIRE_KIND" "$HIRE_NAME_OF" "$HIRE_TEXT" >> '${inbox}'`,
    run() { fs.writeFileSync(flag, ""); }, halt() { fs.rmSync(flag, { force: true }); },
    got() { try { return fs.readFileSync(inbox, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } },
    /** One turn as buzz-acp leaves it: a user message from the chat and the agent's answer (closed or still running). */
    turn(session, ask, answer, { closed = true } = {}) {
      const file = path.join(config, "projects", X.projectKey(dir), `${session}.jsonl`);
      const rows = [
        { type: "user", entrypoint: "sdk-cli", sessionId: session, timestamp: new Date().toISOString(), message: { role: "user", content: ask } },
        { type: "assistant", entrypoint: "sdk-cli", sessionId: session, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: answer }], stop_reason: closed ? "end_turn" : null } },
      ];
      fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
      return file;
    },
  };
}

function fresh() {
  for (const n of Object.keys(store.load().hires)) store.update((d) => { delete d.hires[n]; });
  return herdr();
}
const attach = (h, name, a, more = {}) => X.attach(h.sys, { name, dir: a.dir, config: a.config, status: a.status, start: a.start, stop: a.stop, tell: a.tell, where: "acme-bridge on this machine", about: "answers in #content", ...more });

test("toolkit#375 fila 25: attach gives it its own space with its card as the only tab, and finds its conversation", () => {
  const h = fresh();
  const a = harness("seo");
  a.turn("s-old", "hi", "hello");
  fs.utimesSync(path.join(a.config, "projects", X.projectKey(a.dir), "s-old.jsonl"), new Date(clock - 3_600_000), new Date(clock - 3_600_000));
  a.turn("s-new", "draft the post", "Draft ready in posts/x.md");
  a.run();
  const f = attach(h, "seo", a);
  assert.equal(f.session, "s-new", "the newest transcript of its folder in its own config");
  assert.ok(f.space && f.card?.pane && f.card.tab);
  const sp = h.spaces[f.space];
  assert.equal(sp.name, "seo");
  assert.deepEqual(Object.keys(sp.tabs), [f.card.tab], "the shell space.new starts with is gone: the card is its only tab");
  assert.deepEqual(h.panes[f.card.pane], { pane: f.card.pane, mod: "hire-card", props: { name: "seo" }, space: f.space, tab: f.card.tab });
  assert.equal(f.terminal, null);
  assert.ok(!h.calls.some((c) => c[0] === "hc" && c[1] === "run"), "no terminal, no Claude opened");
  const ls = spawnSync(process.execPath, [CLI, "ls", "--json"], { encoding: "utf8", env: process.env });
  const row = JSON.parse(ls.stdout).hires.find((x) => x.name === "seo");
  assert.equal(row.external.where, "acme-bridge on this machine", "machine readers see it is external and where it lives");
  assert.equal(row.external.config, a.config);
});

test("toolkit#375 fila 25: its state comes from its status command, what it does and its last words from its transcript", () => {
  const h = fresh();
  const a = harness("probe");
  a.turn("s1", "what's new?", "Three new leads today.");
  a.run();
  attach(h, "probe", a);
  A.tick(h.sys, later());
  assert.equal(get("probe").state, "awake");
  assert.equal(get("probe").activity, "idle", "its last turn closed");
  assert.equal(get("probe").lastSaid, "Three new leads today.");
  a.turn("s1", "and the report?", "Writing it now", { closed: false });
  A.tick(h.sys, later());
  assert.equal(get("probe").activity, "working", "a turn still open, written to just now");
  a.halt();
  const log = A.tick(h.sys, later());
  assert.equal(get("probe").state, "asleep");
  assert.ok(log.some((l) => /probe: stopped running \(outside Herdr\)/.test(l)));
  assert.equal(h.spaces[get("probe").space].tabs[get("probe").card.tab].name, "💤 probe", "its tab says it isn't running");
  a.run();
  A.tick(h.sys, later());
  assert.equal(get("probe").state, "awake");
  assert.equal(h.spaces[get("probe").space].tabs[get("probe").card.tab].name, "probe");
  // without a status command it never claims to be on
  const b = harness("quiet");
  X.attach(h.sys, { name: "quiet", dir: b.dir, config: b.config });
  A.tick(h.sys, later());
  assert.equal(X.cardExtra(get("quiet")).external.running, null);
  assert.equal(X.cardExtra(get("quiet")).external.status, "Runs outside Herdr");
});

test("toolkit#375 fila 25: one incarnation — wake runs its start command, never a Claude; the daemon never sleeps it nor ends it", () => {
  const h = fresh();
  const a = harness("bot");
  a.turn("s1", "hi", "hello");
  attach(h, "bot", a);
  A.tick(h.sys, later());
  assert.equal(get("bot").state, "asleep");
  assert.equal(A.wake(h.sys, "bot"), "bot started (outside Herdr)");
  assert.ok(fs.existsSync(a.flag), "its start command ran");
  assert.equal(A.wake(h.sys, "bot"), "bot already runs (outside Herdr)");
  for (let i = 0; i < 4; i++) A.tick(h.sys, later());
  assert.equal(get("bot").state, "awake");
  assert.ok(get("bot").external, "still external");
  assert.ok(!h.calls.some((c) => c[0] === "hc" && c[1] === "run"), "never opened in a terminal");
  assert.ok(!h.calls.some((c) => c.includes("pane.split")), "never put to sleep into a card by the daemon");
  assert.ok(!h.ran.some((c) => /claude/.test(c)), "never `claude --resume`");
  // a start that fails says why, and opens nothing instead
  a.halt();
  store.update((d) => { d.hires.bot.external.start = "echo 'unit not found' >&2; exit 4"; });
  A.tick(h.sys, later());
  assert.throws(() => A.wake(h.sys, "bot"), /start command failed: unit not found/);
  assert.ok(!h.calls.some((c) => c[0] === "hc" && c[1] === "run"));
});

test("toolkit#375 fila 25: a message or an alarm reaches it through its tell command, starting it first if it can", () => {
  const h = fresh();
  const a = harness("seo");
  a.turn("s1", "hi", "hello");
  a.run();
  attach(h, "seo", a);
  const r = A.tell(h.sys, "seo", "publish the draft", { from: "ana" });
  assert.equal(r.did, "delivered");
  assert.equal(store.waiting("seo").length, 0);
  assert.match(a.got()[0], /^message\|seo\|.*ana.*publish the draft/, "a letter signed with who sent it, HIRE_NAME_OF set");
  a.halt();
  store.update((d) => { d.hires.seo.state = "asleep"; });
  assert.equal(A.tell(h.sys, "seo", "are you there?", { from: "ana" }).did, "woke", "not running: started, then told");
  assert.ok(fs.existsSync(a.flag));
  assert.equal(a.got().length, 2);
  // an alarm rings on the daemon's pass and goes the same way
  A.alarm("seo", new Date(clock + 60_000).toISOString(), "weekly report");
  A.tick(h.sys, later(120));
  assert.match(a.got().at(-1), /weekly report/);
  assert.equal(store.waiting("seo").length, 0);
  // a tell command that fails keeps the message, and the reason shows as stuck
  store.update((d) => { d.hires.seo.external.tell = "echo 'relay down' >&2; exit 1"; });
  assert.equal(A.tell(h.sys, "seo", "again", { from: "ana" }).did, "queued");
  assert.equal(store.waiting("seo").length, 1);
  assert.match(att.stuckReason(h.sys, get("seo")), /its tell command fails: tell failed: relay down/);
});

test("toolkit#375 fila 25: without a tell command, tell and alarm refuse plainly instead of queueing forever", () => {
  const h = fresh();
  const a = harness("mute");
  X.attach(h.sys, { name: "mute", dir: a.dir, config: a.config, status: a.status, where: "a bot on another box" });
  assert.throws(() => A.tell(h.sys, "mute", "hi"), /runs outside Herdr \(a bot on another box\) and has no tell command/);
  assert.throws(() => A.alarm("mute", "+5m", "x"), /no tell command, so an alarm couldn't reach it/);
  assert.equal(store.waiting("mute").length, 0);
});

test("toolkit#375 fila 25: its session follows by itself when the harness restarts, and history reads its own config", () => {
  const h = fresh();
  const a = harness("seo");
  a.turn("s-before", "hi", "hello");
  a.run();
  attach(h, "seo", a);
  const f2 = a.turn("s-after", "after the restart", "Back, picking up the post.");
  fs.utimesSync(f2, new Date(clock + 5_000), new Date(clock + 5_000));
  A.tick(h.sys, later());
  assert.equal(get("seo").session, "s-after");
  const hist = spawnSync(process.execPath, [CLI, "history", "seo", "--json"], { encoding: "utf8", env: process.env });
  const turns = JSON.parse(hist.stdout).turns;
  assert.deepEqual(turns.map((t) => t.text), ["after the restart", "Back, picking up the post."], "read from its config, not CLAUDE_CONFIG_DIR");
});

test("toolkit#375 fila 25: a Herdr terminal that resumes its session is a twin: said on its card and notified once", () => {
  const h = fresh();
  const a = harness("seo");
  a.turn("s1", "hi", "hello");
  a.run();
  attach(h, "seo", a);
  const t = h.other("tb-twin", { status: "idle" });
  h.terminals[t].foreground = { argv: ["claude", "--resume", "s1"] };
  const log = A.tick(h.sys, later());
  assert.equal(get("seo").twin, t);
  assert.ok(log.some((l) => /a twin in Herdr/.test(l)));
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /two copies of one agent/);
  A.tick(h.sys, later());
  assert.equal(h.notes.length, 1, "once");
  assert.equal(X.cardExtra(get("seo")).external.twin, t);
});

test("toolkit#375 fila 25: an awake Herdr hire can't be attached (one incarnation); an asleep one converts and keeps its alarms", () => {
  const h = fresh();
  const a = harness("pm");
  const f = A.create(h.sys, { name: "pm", dir: a.dir });
  assert.throws(() => attach(h, "pm", a), /awake in Herdr .* put it to sleep first/);
  A.alarm("pm", new Date(clock + 3_600_000).toISOString(), "standup");
  store.update((d) => { Object.assign(d.hires.pm, { state: "asleep", terminal: null }); });
  h.terminals[f.terminal].state = "finished";
  const g = attach(h, "pm", a, { about: undefined });
  assert.ok(g.external);
  assert.equal(g.alarms.length, 1);
  assert.equal(g.alarms[0].text, "standup");
});

test("toolkit#375 fila 25: hire stop runs its stop command; a Herdr hire can't be stopped from outside", () => {
  const h = fresh();
  const a = harness("seo");
  a.run();
  attach(h, "seo", a);
  assert.equal(X.stop(h.sys, "seo"), "seo stopped (outside Herdr)");
  assert.ok(!fs.existsSync(a.flag));
  assert.equal(get("seo").state, "asleep");
  A.create(h.sys, { name: "inside", dir: a.dir });
  assert.throws(() => X.stop(h.sys, "inside"), /lives in Herdr/);
  process.env.HIRE_NAME = "seo"; // `hire sleep` from inside it: its harness decides, not Herdr
  try { assert.throws(() => A.sleepRequest(h.sys, {}), /runs outside Herdr; its own harness decides when it stops/); }
  finally { delete process.env.HIRE_NAME; }
});

test("toolkit#375 fila 25: its card says where it runs, whether it runs, its last words and what it can do", async () => {
  const h = fresh();
  const a = harness("seo");
  a.turn("s1", "status?", "All three posts are scheduled.");
  a.run();
  attach(h, "seo", a);
  A.tick(h.sys, later());
  const card = spawnSync(process.execPath, [CLI, "card", "seo"], { encoding: "utf8", env: process.env });
  const d = JSON.parse(card.stdout);
  assert.equal(d.external.where, "acme-bridge on this machine");
  assert.equal(d.external.running, true);
  assert.equal(d.external.status, "Running · idle");
  assert.equal(d.external.said, "All three posts are scheduled.");
  assert.deepEqual([d.external.canStart, d.external.canStop, d.external.canTell], [true, true, true]);
  assert.match(d.face, /seo-awake\.svg$/, "awake face while it runs");
  const F = await import("../../cli/faces.mjs");
  assert.equal(F.liveState(get("seo"), null), "awake", "its space's face: awake while it runs, though it has no terminal");
  assert.equal(F.liveState({ ...get("seo"), activity: "working" }, null), "working");
  assert.equal(F.liveState({ ...get("seo"), state: "asleep" }, null), "asleep");
  // the card's keys: Enter starts, s stops, h reads its conversation, typing does nothing
  assert.equal(keys.keyAction({ keystroke: "enter" }, { external: true }), "wake");
  assert.equal(keys.keyAction({ keystroke: "s", key_char: "s" }, { external: true }), "stop");
  assert.equal(keys.keyAction({ keystroke: "h", key_char: "h" }, { external: true }), "history");
  assert.equal(keys.keyAction({ keystroke: "x", key_char: "x" }, { external: true }), null);
  assert.equal(keys.keyAction({ keystroke: "x", key_char: "x" }), "type", "a Herdr hire still starts a message by typing");
  assert.equal(keys.keyAction({ keystroke: "s", key_char: "s" }), "type", "s and h are letters of a message for a Herdr hire");
});
