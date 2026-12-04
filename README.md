<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png">
  <img alt="herdr-hires: Claude Code agents that sleep until there's work" src="assets/banner-light.png">
</picture>

# herdr-hires

**ChatGPT has Dots. Grok has Bots. Claude Code now has Hires: workers with a name, a face and a desk in Herdr, asleep until there's work.**

A hire is a Claude Code session with a name and a job, working in its own [Herdr](https://herdr.dev) space. When it's done, it falls asleep: its process ends, so it holds no memory and spends no tokens. When someone calls its name, its alarm rings or a webhook arrives, it wakes up in its own tab, with its whole conversation, and gets to work.

<sub>Built by <a href="https://cofoundy.dev/?utm_source=github&utm_medium=readme&utm_campaign=herdr-hires">Cofoundy</a>, the agency that open-sources its own tools.</sub>

<!-- VIDEO -->

![scout is asleep; hire tell scout wakes it in its own tab, it finds the answer in the code, replies and falls back asleep](assets/demo.gif)

## What it looks like

```text
$ hire scout --about "Watches CI on main and fixes what breaks"
scout is hired, in a space of its own. It will say hello, then fall asleep.

  scout ▸ Hi, I'm scout. I watch CI on main and fix what breaks. Going to sleep until someone needs me.
  (scout's tab turns into a card: 💤 asleep · wakes when someone writes to it)

$ hire tell scout "CI is red on main: https://github.com/you/app/actions/runs/123"
scout woke up with your message

  scout ▸ The failing test is the date parser: it assumes UTC. Fixed it in #48. Going back to sleep.
```

Asleep, its tab becomes its room at night: the hire dozing on its rug, with who it is, what it's waiting for, what wakes it and where it left off. Press Enter there and it wakes up by hand.

The sidebar gets a **Hires** list above Herdr's agents list: one card per hire with its face, whether it's asleep, on the clock or needs you, and when its next alarm rings. Click one to open its tab. `setup` adds the list to your own layouts once; `hire sidebar off` takes it away. Herdr's shipped layouts take no new blocks, so on `main` run `herdr-app do layout.clone --name main` first, then `hire sidebar`.

## Made for

🔁 **The agent you keep around.** The one that knows your client's repo, watches CI, reviews PRs or writes the weekly report. It keeps its context for weeks and costs nothing between jobs.

⏰ **Waiting without babysitting.** "Check the deploy in 30 minutes." "Ping me at 9 with what broke overnight." The hire sets its own alarm, sleeps, and comes back on time.

🤝 **Agents that hand work to each other.** Inside a hire, `hire tell reviewer "PR #48 is ready"` wakes the reviewer. The message arrives signed with the sender's name.

🪝 **Anything that can POST.** CI, a cron job, a form, your phone's shortcuts: one HTTP call wakes a hire with the payload as its first prompt.

## Install

You need Herdr, Claude Code and Node 18 or newer (tested on macOS and Arch Linux with Claude Code 2.1.336). In a terminal (not inside Claude):

```sh
claude plugin marketplace add cofoundy/herdr-hires
claude plugin install herdr-hires@herdr-hires
```

Then start Claude Code once inside Herdr: the plugin installs its card into Herdr and puts the `hire` command in `~/.local/bin`. Make your first one from any terminal, or just ask Claude: *"make me a hire called scout that watches CI on main"*.

```sh
hire scout --dir ~/code/app --about "Watches CI on main and fixes what breaks"
```

The first time a hire starts in a folder Claude Code hasn't seen, it asks whether you trust it: answer in the hire's tab.

<details>
<summary>Without the plugin manager</summary>

```sh
git clone https://github.com/cofoundy/herdr-hires.git
node herdr-hires/cli/hire.mjs setup
```

`setup` copies the card and the sidebar list into `~/.config/herdr-app/mods/` (`hire-card`, `hire-roster`), checks them with `herdr-app check`, adds the Hires list to your own layouts, and writes `~/.local/bin/hire`. The skills that teach hires to sleep live in `skills/`; copy them to `~/.claude/skills/` to use them outside the plugin.
</details>

## Everything it does

```text
hire <name> --about "..." [--dir D] [-- <claude flags>]   hire one, in its own space
hire tell <name> <message…>              write to it (asleep: wakes it · busy: delivered when its turn ends)
hire alarm <name> --at <when> [message]  +30m, +2h, +1d, 09:30, or an ISO date
hire sleep [--why W] [--note N] [--until <when>]   (inside a hire) sleep when this turn ends
hire wake <name>                         wake it by hand
hire ls                                  who exists, awake or asleep, what they wait for
hire adopt <name> [--about "..."]        turn the Claude Code session you're in into a hire
hire webhook on [--port 7717]            let anything POST /tell/<name>
hire forget <name>                       remove it (its conversation stays in Claude Code)
```

Hires learn all of this from their system prompt and the plugin's `sleep` skill, so you rarely type `hire sleep` yourself: a hire puts itself to sleep when it's waiting, and writes the note its future self reads on waking.

**How a message gets in.** A hire that's asleep wakes up with the message as its first prompt. One that's working gets it as soon as its turn ends. One that's idle gets it typed in right away. Messages that pile up while it sleeps arrive together.

**A nap you can cancel.** A hire falls asleep only when its turn ends. If you write to it before that, it stays awake.

**Flags for unattended wakes.** A hire that wakes up alone will stop at the first permission prompt, and Herdr shows it as waiting for you. To let it act alone, give it flags when you hire it; they're replayed on every wake:

```sh
hire scout --about "..." -- --permission-mode acceptEdits
```

## Webhooks

```sh
hire webhook on
```

prints the URL and a token. Then, from anything on this machine:

```sh
curl -X POST http://127.0.0.1:7717/tell/scout \
  -H "Authorization: Bearer $TOKEN" \
  -d "The nightly build failed: https://ci.example.com/runs/991"
```

A JSON body works too: `{"from": "github", "text": "..."}`. It listens on 127.0.0.1 only. To reach it from outside (GitHub Actions, a phone), put it behind something you already trust, such as Tailscale or a tunnel, and keep the token secret (`hire webhook on --host 0.0.0.0` binds every interface).

## Faces

Every hire gets a face of its own color, awake and asleep: a small cube, the same family as the faces of Cofoundy's own agents. With [herdr-spacebar](https://github.com/cofoundy/herdr-spacebar) installed, the face shows in the Spaces sidebar: breathing while it's awake, eyes closed with an "asleep" chip while it sleeps. Without it, the card in its tab still shows the face.

## What it runs and writes

Herdr mods and Claude Code plugins are trusted code, so here is all of it:

- **Runs** `hc` (ls, get, run, send, read, kill, rm, label) and `herdr-app` (ls, check, and the `pane.split`, `pane.close`, `pane.rename`, `tab.rename`, `space.rename`, `space.select` and `tab.select` commands), and `claude` in the hires' own terminals.
- **A small daemon** (`hire daemon status`): one Node process that rings alarms, puts a hire to sleep when its turn ends and delivers messages that waited. It starts on demand with any `hire` command, a sleeping hire's card, or a Claude Code session start, and exits five minutes after the last hire is gone. With the webhook on, it also listens on its port.
- **Writes** its store in `~/.local/state/herdr-hires/` (the hires, waiting messages, last screens, a log), the card and the sidebar list in `~/.config/herdr-app/mods/hire-card/` and `hire-roster/`, a `hires` block in your own layouts (`hire sidebar off` removes it), faces and rooms in `~/.config/herdr-app/data/hires/`, `~/.local/bin/hire`, and, if herdr-spacebar is installed, its own entries in spacebar's `live.json`.
- **Saves** a hire's last screen when it falls asleep (`hire screen <name>`, or `h` on its card), in that same store.
- **Sends** nothing anywhere: no network calls, no telemetry. The webhook only listens.

## Limits

- Claude Code only, on this machine (not on Herdr's remote machines yet).
- Claude Code deletes conversations after 30 days unless `cleanupPeriodDays` in `~/.claude/settings.json` says otherwise. A hire asleep longer than that can't come back: raise it (`"cleanupPeriodDays": 730`).
- After a reboot, alarms ring once the daemon is back: open Claude Code, run any `hire` command, or look at a sleeping hire's tab.
- A hire's card appears when its tab is shown; until then the tab is there, named `💤 <name>`.

## License

Apache-2.0 ([LICENSE](LICENSE)). Not affiliated with OpenAI, xAI or Anthropic.
