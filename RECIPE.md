# herdr-familiars

A pane mod, `familiar-card`, that takes the tab of a sleeping familiar: a Claude Code agent with a name whose
process ended so it holds no memory. The card shows the familiar's face, name and what it does, how long it has
been asleep, what it waits for, what wakes it (its alarms, a message by name, a webhook) and where it left off.
Enter, or typing anything, wakes it in that same tab with its whole conversation; `h` opens its last screen.

The card is drawn from `familiar card <name> --json` (the CLI in `cli/`), read on open, every 20 seconds and
whenever the store folder changes. The CLI and a small daemon do the rest: `familiar sleep` from inside the agent,
the card split beside its terminal when its turn ends, the terminal killed, and on a message `pane.split` with
`claude --resume <session> "<the message>"` beside the card, which then closes.

![herdr-familiars](preview.png)
