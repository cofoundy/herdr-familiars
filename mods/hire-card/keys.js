// Pure: what a key press on the card does when its message box doesn't have the keyboard. Enter wakes the hire;
// a typed character starts a message to it (the box takes the keyboard and that character); the rest does nothing.
// Tested in tests/card.test.mjs.
export function keyAction(e) {
  const k = e?.keystroke ?? "";
  if (k === "enter") return "wake";
  const ch = e?.key_char;
  if (ch && !e?.modifiers?.platform && !e?.modifiers?.control && !e?.modifiers?.alt && /\S/.test(ch)) return "type";
  return null;
}
