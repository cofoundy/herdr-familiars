---
name: hire
description: Use when the user wants a named, long-lived Claude Code agent in Herdr (a "hire"), or wants to talk to one by name. Make one, write to it (asleep, it wakes up with the message), set it an alarm, list who exists and what wakes them, let a webhook reach it, or forget it. Triggers - "make a hire", "create an agent called X", "persistent agent", "tell scout to…", "ask the reviewer hire", "wake X at 9", "which hires are asleep", "hire ls", "webhook to wake an agent".
---

# hire: named agents that sleep until someone needs them

A hire is a Claude Code session with a name, living in its own Herdr space. When it has nothing to do it
falls asleep: its process ends (no memory, no tokens) and its tab shows a card with what it waits for. When
someone writes to it by name, an alarm rings or a webhook arrives, it wakes up **in the same tab, with its whole
conversation**, and the message is its first prompt.

Call the CLI as `hire`. If that isn't on PATH yet, run the plugin's own copy once to install it:
`node "${CLAUDE_PLUGIN_ROOT}/cli/hire.mjs" setup` (it also installs the card into Herdr).

```bash
hire new scout --dir ~/code/app --about "Watches CI on main and fixes what breaks"   # its own space; it says hello and sleeps
hire tell scout "CI failed on main: https://…"     # awake: typed into it; busy: delivered when its turn ends; asleep: wakes it
hire alarm scout --at 09:00 "Check last night's deploy"   # +30m, +2h, +1d, 09:30, or an ISO date
hire ls                                           # who exists, awake or asleep, what they wait for, next alarm
hire wake scout                                   # wake it by hand
hire adopt reviewer --about "…"                   # turn THIS session into a hire
hire webhook on                                   # anything can POST /tell/<name> (prints the curl, with its token)
hire forget scout                                 # the conversation stays in Claude Code
```

- Names are lowercase letters, digits and dashes. Pick one that says the job (`ci-watcher`, `pr-buddy`).
- Extra Claude Code flags for every start and wake go after `--` on `new` (for example `-- --permission-mode acceptEdits`).
  Without one, a hire that wakes alone stops at the first permission prompt; Herdr shows it as waiting for you.
- A new folder shows Claude Code's "trust this folder?" question on the hire's first start: answer it in its tab.
- Messages from another hire arrive signed with its name, so hires can hand work to each other:
  inside a hire, `hire tell <other> "…"` is all it takes.
- A hire whose turn ends with a question or a `Your turn: …` line shows in Herdr's «Needs you» and its tab starts with
  `❓ ` until you write to it; a message that can't reach a hire for 3 minutes notifies you (`hire attention` lists both).
  A hire stopped at Claude's usage-limit screen is resumed after the reset (it picks «Stop and wait», never credits).
- Config in `~/.local/state/herdr-hires/config.json`, one line each:
  - `attend`: `"hires"` (default) or `"all"`: «Needs you» and the usage-limit resume also for every other Claude in Herdr (`hire attend all`).
  - `limit_reply`: what is typed after a usage-limit reset (default `"continue"`).
  - `machine_prefixes`: extra message prefixes that are not a person writing (so they don't clear «Needs you»).
  - `notify_title`: the title of system notifications (default `"hire"`).
  - `stuck_remind_min`: how often a stuck message notifies again, in minutes (default 120; 0 = once).
