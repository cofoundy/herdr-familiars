import test from "node:test";
import assert from "node:assert/strict";
import { keyAction } from "../mods/hire-card/keys.js";

test("enter wakes it, typing starts a message to it, the rest does nothing", () => {
  assert.equal(keyAction({ keystroke: "enter" }), "wake");
  assert.equal(keyAction({ keystroke: "h", key_char: "h" }), "type");
  assert.equal(keyAction({ keystroke: "a", key_char: "a" }), "type");
  assert.equal(keyAction({ keystroke: "cmd-c", key_char: "c", modifiers: { platform: true } }), null);
  assert.equal(keyAction({ keystroke: "ctrl-a", key_char: "a", modifiers: { control: true } }), null);
  assert.equal(keyAction({ keystroke: "up" }), null);
  assert.equal(keyAction({ keystroke: "space", key_char: " " }), null);
});
