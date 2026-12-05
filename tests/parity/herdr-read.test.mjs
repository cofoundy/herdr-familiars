// toolkit#375 fila 22 · Reading terminals (hc and the app): hc's list and one terminal, where a terminal sits, a tab's
// name, a space by name, the tab on screen, what a terminal is doing (a mute Claude, a shell still starting, a shell
// left behind) and Claude Code's session file. Reproduces cofoundy-toolkit sesiones.py Herdr, hc_json, app_json,
// estado_hc, session_of, sesion_de_pid, resume_de, es_claude, es_huerfano, showing.
import test from "node:test";
import assert from "node:assert/strict";
import { freshHome, herdrPlus, PROMPT_SCREEN } from "./herdr-plus.mjs";

freshHome();
const H = await import("../../cli/herdr.mjs");
const RD = await import("../../cli/ready.mjs");

test("hc and the app: list, one terminal, its place, a tab's name, a space by name, the tab in front", () => {
  const h = herdrPlus();
  const t = h.external(["claude"], { space: "spA", tab: "tbA" });
  h.spaces.spA.name = "Acme"; h.spaces.spA.tabs.tbA.name = "❓ PM";
  assert.ok(H.hcLs(h.sys)[t]);
  assert.equal(H.hcGet(h.sys, t).address, t);
  assert.deepEqual(H.placeOf(h.sys, t), { space: "spA", tab: "tbA", pane: `p${h.n}`, spaceName: "Acme" });
  assert.equal(H.tabName(h.sys, "tbA"), "❓ PM");
  assert.equal(H.spaceNamed(h.sys, "acme").id, "spA");
  assert.equal(H.spaceNamed(h.sys, "nope"), null);
  assert.equal(H.tabInFront(h.sys, "tbA"), false);
  h.front = "tbA";
  assert.equal(H.tabInFront(h.sys, "tbA"), true);
  const dead = { ...h.sys, exec: () => ({ code: 1, stdout: "", stderr: "down" }) };
  assert.equal(H.hcLs(dead), null, "hc didn't answer: null, not an empty list");
});

test("what a terminal is doing, closely", () => {
  const h = herdrPlus();
  const t = h.external(["claude"], { status: "working" });
  assert.equal(RD.liveState(h.sys, t, "s").state, "working");
  h.idle(t);
  assert.deepEqual([RD.liveState(h.sys, t, "s").state, RD.liveState(h.sys, t, "s").reported], ["idle", true]);
  h.terminals[t].status = "done";
  assert.equal(RD.liveState(h.sys, t, "s").state, "idle");
  Object.assign(h.terminals[t], { agent: "zsh", status: undefined, foreground: { argv: ["/bin/zsh", "-lic", "cd x; claude"] } });
  assert.equal(RD.liveState(h.sys, t, "s").state, "starting", "its login shell hasn't reached Claude yet");
  h.terminals[t].foreground = { argv: ["-zsh", "-li"] };
  assert.equal(RD.liveState(h.sys, t, "s").state, "shell", "Claude ended and left its shell");
  h.mute(t);
  assert.equal(RD.liveState(h.sys, t, "s").state, "working", "mute and no signals: working, never typed over");
  h.screens[t] = PROMPT_SCREEN;
  h.sessionFile(t, "s");
  assert.deepEqual([RD.liveState(h.sys, t, "s").state, RD.liveState(h.sys, t, "s").reported], ["idle", false]);
  assert.equal(RD.liveState(h.sys, t, "other").state, "working", "the session file names another session");
  h.terminals[t].state = "finished";
  assert.equal(RD.liveState(h.sys, t, "s").state, "gone");
  assert.equal(RD.liveState(h.sys, "t999", "s").state, "gone");
});

test("argv and session file readers", () => {
  assert.equal(RD.sessionInArgv(["claude", "--dangerously-skip-permissions", "--resume", "abc"]), "abc");
  assert.equal(RD.sessionInArgv(["claude", "-r", "abc"]), "abc");
  assert.equal(RD.sessionInArgv(["claude", "--resume=abc"]), "abc");
  assert.equal(RD.sessionInArgv(["claude", "--session-id", "abc"]), "abc");
  assert.equal(RD.sessionInArgv(["claude", "--resume"]), null);
  assert.ok(RD.isClaude(["/opt/bin/claude", "-c"]));
  assert.ok(!RD.isClaude(["zsh"]));
  assert.ok(RD.isStartingShell(["/bin/zsh", "-lic", "x"]));
  assert.ok(!RD.isStartingShell(["-zsh", "-li"]));
  const h = herdrPlus();
  const t = h.external(["claude"]);
  const pid = h.sessionFile(t, "sess-1");
  assert.equal(RD.sessionOfPid(pid), "sess-1");
  assert.equal(RD.sessionOfPid(123456), null);
});

test("the argv of a hire: identity and HIRE_NAME, or plain; the environment before claude", () => {
  const f = { name: "scout", dir: "/tmp", session: "s1", flags: ["--model", "haiku"] };
  const a = H.claudeArgv(f, { resume: true, system: "you are scout", env: { A: "1", "bad key": "x" } });
  assert.ok(a.includes("HIRE_NAME=scout") && a.includes("A=1") && !a.includes("bad key=x"));
  assert.ok(a.indexOf("A=1") < a.indexOf("claude"));
  assert.deepEqual(a.slice(a.indexOf("--resume"), a.indexOf("--resume") + 2), ["--resume", "s1"]);
  const p = H.claudeArgv({ ...f, plain: true }, { resume: true, system: "ignored" });
  assert.deepEqual(p.slice(p.indexOf("env")), ["env", "claude", "--resume", "s1", "--model", "haiku"]);
});
