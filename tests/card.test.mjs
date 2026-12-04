import test from "node:test";
import assert from "node:assert/strict";
import { keyAction } from "../mods/familiar-card/keys.js";

test("enter or typing wakes it, h shows the screen, the rest does nothing", () => {
  assert.equal(keyAction({ keystroke: "enter" }), "wake");
  assert.equal(keyAction({ keystroke: "h", key_char: "h" }), "screen");
  assert.equal(keyAction({ keystroke: "a", key_char: "a" }), "wake");
  assert.equal(keyAction({ keystroke: "cmd-c", key_char: "c", modifiers: { platform: true } }), null);
  assert.equal(keyAction({ keystroke: "ctrl-a", key_char: "a", modifiers: { control: true } }), null);
  assert.equal(keyAction({ keystroke: "up" }), null);
  assert.equal(keyAction({ keystroke: "space", key_char: " " }), null);
});
