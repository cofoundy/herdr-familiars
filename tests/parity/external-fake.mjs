// The fake Herdr for external hires (`hire attach --external`): attention-fake plus space.new / tab.new with a mod, and
// the agent's own commands really run by `sh` over files in a temp folder. Shared by attach (row 25) and the rows of the
// buzz-acp pilot that move to the engine (L1, L2).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { attentionHerdr } from "./attention-fake.mjs";

/** Claude Code's folder for a working directory (as external.mjs projectKey). */
const projectKey = (dir) => path.resolve(dir).replace(/[^A-Za-z0-9]/g, "-");

/** The fake Herdr, plus what attach needs: space.new / tab.new with a mod, and the agent's commands run by a real sh. */
export function herdr() {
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
export function harness(root, name) {
  const home = fs.mkdtempSync(path.join(root, `${name}-`));
  const dir = path.join(home, "work"), config = path.join(home, "claude");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(config, "projects", projectKey(dir)), { recursive: true });
  const flag = path.join(home, "running"), inbox = path.join(home, "inbox");
  return {
    dir, config, flag, inbox,
    status: `test -f '${flag}'`, start: `touch '${flag}'`, stop: `rm -f '${flag}'`,
    tell: `printf '%s|%s|%s|%s|%s\\n' "$HIRE_KIND" "$HIRE_NAME_OF" "$HIRE_ID" "$HIRE_FROM" "$HIRE_TEXT" >> '${inbox}'`,
    run() { fs.writeFileSync(flag, ""); }, halt() { fs.rmSync(flag, { force: true }); },
    got() { try { return fs.readFileSync(inbox, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } },
    /** One turn as buzz-acp leaves it: a user message from the chat and the agent's answer (closed or still running). */
    turn(session, ask, answer, { closed = true } = {}) {
      const file = path.join(config, "projects", projectKey(dir), `${session}.jsonl`);
      const rows = [
        { type: "user", entrypoint: "sdk-cli", sessionId: session, timestamp: new Date().toISOString(), message: { role: "user", content: ask } },
        { type: "assistant", entrypoint: "sdk-cli", sessionId: session, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: answer }], stop_reason: closed ? "end_turn" : null } },
      ];
      fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
      return file;
    },
  };
}

