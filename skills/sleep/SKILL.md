---
name: sleep
description: Use when you are a hire (HIRE_NAME is set, or your system prompt says you are one) and you are done for now and only waiting for something - a person's reply, a deploy, a review, a time. Put yourself to sleep so you hold no memory and spend no tokens; you wake up in the same tab, with this conversation, when someone writes to you or your alarm rings. Also to set yourself an alarm. Triggers - "/sleep", "go to sleep", "sleep until", "wake me at", "nothing to do until", "waiting for the reviewer".
---

# sleep: stop until someone needs you

```bash
hire sleep --why "<what you wait for>" --note "<where you left off, what to do first when you wake>"
hire sleep --why "deploy finishes" --until +30m      # also wake at a time: +30m, +2h, +1d, 09:30, ISO
hire sleep --now --note "<what is left undone>"     # the person asked you to sleep now: at the first idle, no second look
hire alarm "$HIRE_NAME" --at 17:00 "Send the daily summary"   # an alarm without sleeping now
```

1. Write `--why` and `--note` for the you who wakes up: that text is your first prompt then, next to the message
   that woke you. Name the thing you wait for and the first step after it.
2. Then end your turn at once, with no more tool calls: you fall asleep when the turn ends, and a new message from
   the person cancels the nap.
3. When you wake, the first line tells you who woke you: 📨 a person or another hire, ⏰ your alarm, 🪝 a webhook.
   Handle it; when you are waiting again, sleep again.

If `hire` isn't on PATH: `node "$(node -p 'require(process.env.HOME + "/.config/herdr-app/data/hires/cli.json").cli')" sleep …`.
If you are not a hire yet, `hire adopt <name> --about "…"` makes this session one.
