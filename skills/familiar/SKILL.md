---
name: familiar
description: Use when the user wants a named, long-lived Claude Code agent in Herdr (a "familiar"), or wants to talk to one by name. Make one, write to it (asleep, it wakes up with the message), set it an alarm, list who exists and what wakes them, let a webhook reach it, or forget it. Triggers - "make a familiar", "create an agent called X", "persistent agent", "tell scout to…", "ask the reviewer familiar", "wake X at 9", "which familiars are asleep", "familiar ls", "webhook to wake an agent".
---

# familiar: named agents that sleep until someone needs them

A familiar is a Claude Code session with a name, living in its own Herdr space. When it has nothing to do it
falls asleep: its process ends (no memory, no tokens) and its tab shows a card with what it waits for. When
someone writes to it by name, an alarm rings or a webhook arrives, it wakes up **in the same tab, with its whole
conversation**, and the message is its first prompt.

Call the CLI as `familiar`. If that isn't on PATH yet, run the plugin's own copy once to install it:
`node "${CLAUDE_PLUGIN_ROOT}/cli/familiar.mjs" setup` (it also installs the card into Herdr).

```bash
familiar new scout --dir ~/code/app --about "Watches CI on main and fixes what breaks"   # its own space; it says hello and sleeps
familiar tell scout "CI failed on main: https://…"     # awake: typed into it; busy: delivered when its turn ends; asleep: wakes it
familiar alarm scout --at 09:00 "Check last night's deploy"   # +30m, +2h, +1d, 09:30, or an ISO date
familiar ls                                           # who exists, awake or asleep, what they wait for, next alarm
familiar wake scout                                   # wake it by hand
familiar adopt reviewer --about "…"                   # turn THIS session into a familiar
familiar webhook on                                   # anything can POST /tell/<name> (prints the curl, with its token)
familiar forget scout                                 # the conversation stays in Claude Code
```

- Names are lowercase letters, digits and dashes. Pick one that says the job (`ci-watcher`, `pr-buddy`).
- Extra Claude Code flags for every start and wake go after `--` on `new` (for example `-- --permission-mode acceptEdits`).
  Without one, a familiar that wakes alone stops at the first permission prompt; Herdr shows it as waiting for you.
- A new folder shows Claude Code's "trust this folder?" question on the familiar's first start: answer it in its tab.
- Messages from another familiar arrive signed with its name, so familiars can hand work to each other:
  inside a familiar, `familiar tell <other> "…"` is all it takes.
