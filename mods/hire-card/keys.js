// Pure: what a key press on the card does when its message box doesn't have the keyboard. Enter wakes the hire;
// a typed character starts a message to it (the box takes the keyboard and that character); the rest does nothing.
// An external hire (it runs outside Herdr, `hire attach --external`) can't be talked to here: Enter starts it, s stops
// it, h reads its conversation, and typing does nothing. Tested in tests/card.test.mjs and tests/parity/attach.test.mjs.
export function keyAction(e, { external = false } = {}) {
  const k = e?.keystroke ?? "";
  if (k === "enter") return "wake";
  if (external) return k === "h" ? "history" : k === "s" ? "stop" : null;
  const ch = e?.key_char;
  if (ch && !e?.modifiers?.platform && !e?.modifiers?.control && !e?.modifiers?.alt && /\S/.test(ch)) return "type";
  return null;
}
