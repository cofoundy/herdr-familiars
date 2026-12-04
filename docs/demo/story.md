# Demo story

35 s, 1920×1080, captions only (no voice), music from frame 0. Every frame of the Herdr tab is a real
`herdr-app shot` of a hire named scout in a demo repo, asked by a demo user (`USER=sam`); the motion
is HyperFrames (`demo/video/index.html`).

| # | Time | On screen | Caption |
|---|------|-----------|---------|
| 1 | 0–3.4 | scout's card, asleep | ChatGPT has Dots. Grok has Bots. |
| 2 | 3.4–7 | zoom on its face, name and what it does | Claude Code now has hires. Agents with a name, a face and a home of their own in Herdr. |
| 3 | 7–10.5 | spotlight: asleep since, what it waits for | Done for now? It sleeps. Its process ends. Zero tokens, and its whole conversation kept. |
| 4 | 10.5–13.7 | `hire tell scout "Where is the dock's corner radius set?…"` typed under its card | When there's work: call it by name. |
| 5 | 13.7–17.7 | it wakes in that tab; the message arrives with the note it left itself | It wakes in its own tab. With everything it knew, and the note it left for itself. |
| 6 | 17.7–22.6 | it greps the code and answers; back to its card | And gets to work. Reads the code, answers, and goes back to sleep. |
| 7 | 22.8–27 | spotlight on WAKES WHEN: its alarm, a message, the webhook | It also wakes when: an alarm rings, a webhook hits, another hire writes. |
| 8 | 27.3–30.3 | the card | Your own Claude Code. On your machine, on your own plan. |
| 9 | 30.5–35 | end card: three faces, name, repo | herdr-hires · Claude Code agents that sleep until there's work |

Takes: `demo/video/assets/*.png`, cropped from 1890×993 shots at zoom 1.3. Banners and the gallery preview: `demo/hero/` (`python3 build.py <out>`: template.html + layouts.py,
real takes in assets/, rendered with `hyperframes snapshot`).
