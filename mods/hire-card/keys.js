// Pure: what a key press on the card does. Enter or any typed character wakes the hire (waking = talking to
// it); h shows its last screen; arrows, cmd-… and the rest do nothing. Tested in tests/card.test.mjs.
// An external hire (it runs outside Herdr) can't be talked to here: Enter starts it, s stops it, h reads its
// conversation, and typing does nothing.
export function keyAction(e, { external = false } = {}) {
  const k = e?.keystroke ?? "";
  if (k === "enter") return "wake";
  if (external) return k === "h" ? "history" : k === "s" ? "stop" : null;
  if (k === "h") return "screen";
  const ch = e?.key_char;
  if (ch && !e?.modifiers?.platform && !e?.modifiers?.control && !e?.modifiers?.alt && /\S/.test(ch)) return "wake";
  return null;
}
