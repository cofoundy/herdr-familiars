# Contributing

Issues and pull requests are welcome.

- `npm test` runs every test against a fake Herdr (`tests/fake-herdr.mjs`): no window, no Claude Code.
- The rules (time parsing, what a familiar's first prompt says, the card's content, faces) live in
  `cli/rules.mjs` and are pure functions: add a test next to the case you change.
- Everything that calls `hc` or `herdr-app` goes through `cli/herdr.mjs`, so the flows in `tests/flow.test.mjs`
  run the real steps against the fake.
- After editing the card, `familiar setup` copies it into Herdr and runs `herdr-app check`.
- No dependencies: Node's standard library only.
