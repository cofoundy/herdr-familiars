// The fake Herdr of tests/fake-herdr.mjs, plus what attention needs: a tty per terminal that takes OSC 7501 records
// (as herdr-core does: the record becomes the terminal's status), screens to read, keys and forced sends, the active
// tab, system notifications, and Claude Code transcripts on disk.
import fs from "node:fs";
import path from "node:path";
import { fakeHerdr } from "../fake-herdr.mjs";

export const PROMPT = "⏺ Done.\n\n❯ \n  ? for shortcuts\n";

export function attentionHerdr() {
  const h = fakeHerdr();
  Object.assign(h, { osc: [], screens: {}, keys: [], forced: [], notes: [], front: null, digitConfirms: true });
  const base = h.sys.exec;
  const pids = {};
  const terminalOfPid = (pid) => Object.values(h.terminals).find((t) => String(t.foreground?.pid) === String(pid));
  h.sys = {
    ...h.sys,
    platform: "linux",
    writeTty(file, data) {
      const t = terminalOfPid(file.replace(/^\/dev\/ttys/, ""));
      if (!t) return false;
      const fields = Object.fromEntries(data.toString().replace(/^\x1b\]7501;/, "").replace(/\x07$/, "").split(":").map((kv) => kv.split(/=(.*)/s)));
      const msg = fields.msg ? Buffer.from(fields.msg, "base64").toString() : undefined;
      h.osc.push([t.address, fields.state, msg]);
      t.reported = true;
      t.status = fields.state === "clear" ? null : { state: fields.state, app: fields.app, ...(fields.kind ? { kind: fields.kind } : {}), ...(msg ? { msg } : {}) };
      return true;
    },
    exec(cmd, args, opts) {
      if (cmd === "ps") {
        const pid = args.at(-1);
        return terminalOfPid(pid) ? { code: 0, stdout: `ttys${pid}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
      }
      if (cmd === "osascript" || cmd === "notify-send") { h.notes.push(args.at(-1)); return { code: 0, stdout: "", stderr: "" }; }
      if (cmd === "hc") {
        const [sub, t] = args;
        if (sub === "ls") {
          const r = base(cmd, args, opts);
          const d = JSON.parse(r.stdout);
          for (const x of d.terminals) {
            const full = h.terminals[x.address];
            x.agent = full.agent;
            x.status = typeof full.status === "object" && full.status ? full.status.state : full.status;
          }
          return { ...r, stdout: JSON.stringify(d) };
        }
        if (sub === "read") return { code: 0, stdout: h.screens[t] ?? PROMPT, stderr: "" };
        if (sub === "keys") {
          const key = args[2];
          h.keys.push([t, key]);
          const s = h.screens[t] ?? "";
          if ((/^\d$/.test(key) && h.digitConfirms && s.includes(`${key}. Stop and wait`)) || (key === "enter" && s.includes("❯ 1. Stop and wait"))) h.screens[t] = PROMPT;
          return { code: 0, stdout: "{}", stderr: "" };
        }
        if (sub === "send") {
          if (t === "--force") { h.forced.push([args[2], args[3]]); return { code: 0, stdout: "{}", stderr: "" }; }
          const st = h.terminals[t]?.status;
          if ((typeof st === "object" ? st?.state : st) === "blocked") return { code: 9, stdout: "", stderr: "blocked: typing would answer its dialog" };
        }
      }
      if (cmd === "herdr-app" && args[0] === "ls") {
        const r = base(cmd, args, opts);
        const d = JSON.parse(r.stdout);
        for (const s of d.spaces) {
          s.active = h.front?.space === s.id;
          for (const tb of s.tabs) tb.active = h.front?.tab === tb.id;
        }
        return { ...r, stdout: JSON.stringify(d) };
      }
      return base(cmd, args, opts);
    },
  };
  /** Give a terminal a foreground pid (so it has a tty) and set what hc reports about it. */
  h.claude = (t, fields = {}) => {
    const x = h.terminals[t];
    pids[t] ??= 7000 + Object.keys(pids).length;
    x.foreground = { argv: ["claude"], ...x.foreground, pid: pids[t] };
    return Object.assign(x, fields);
  };
  /** A Claude that is not a hire, in a tab of its own. → address */
  h.other = (tab, fields = {}) => {
    const r = JSON.parse(h.sys.exec("hc", ["run", "--label", "herdr.space=sp-other", "--label", `herdr.tab=${tab}`, "--", "claude"]).stdout);
    h.claude(r.address, fields);
    return r.address;
  };
  h.tabOf = (t) => {
    const p = Object.values(h.panes).find((x) => x.terminal === t);
    return p && h.spaces[p.space].tabs[p.tab];
  };
  return h;
}

/** Claude Code's transcript of a session, in CLAUDE_CONFIG_DIR. */
export function transcript(session, rows) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "-work");
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${session}.jsonl`);
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return f;
}
export const said = (text, stop = "end_turn") => ({ type: "assistant", message: { stop_reason: stop, content: [{ type: "text", text }] } });
export const wrote = (text) => ({ type: "user", message: { content: text } });
