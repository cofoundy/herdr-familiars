// Pure: what a key press on the card does. Enter or any typed character wakes the familiar (waking = talking to
// it); h shows its last screen; arrows, cmd-… and the rest do nothing. Tested in tests/card.test.mjs.
export function keyAction(e) {
  const k = e?.keystroke ?? "";
  if (k === "enter") return "wake";
  if (k === "h") return "screen";
  const ch = e?.key_char;
  if (ch && !e?.modifiers?.platform && !e?.modifiers?.control && !e?.modifiers?.alt && /\S/.test(ch)) return "wake";
  return null;
}
