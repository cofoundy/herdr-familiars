// toolkit#375 fila L1 — the buzz-acp pilot's «a mention with no answer from the agent in 4 h → a task for its owner»
// (cofoundy-toolkit skills/buzz/scripts/agente_canal.py analizar, «sordo», PR #417) moves to the engine: a message to an
// external hire counts as delivered only when its harness took it — its tell command, run once per message with that
// message's HIRE_ID, exits 0 only then (the layer checks the agent's own transcript, never the relay's ack). One not
// taken waits, and after STUCK_S its person is told once, with what the command said; taken, it is delivered and the
// stuck clears. Stricter than the pilot's 4 h: the deaf agent (Probe, 2026) is seen in minutes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { herdr, harness } from "./external-fake.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hires-taken-"));
process.env.HIRES_HOME = path.join(root, "state");
process.env.HERDR_APP_HOME = path.join(root, "herdr-app");
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.HIRES_NO_DAEMON = "1";
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const X = await import("../../cli/external.mjs");
const att = await import("../../cli/attention.mjs");
const P = await import("../../cli/plug.mjs");
/** What a layer does: `hire tell <n> --from buzz:<npub> --id <event id> --json` (saved, the daemon delivers), then a pass. */
const tell = (h, name, text, from, id) => { P.tellQueued(name, text, { from, id }); return A.reach(h.sys, name); };

const get = (n) => store.load().hires[n];
const at = (s) => new Date(Date.now() + s * 1000);

/** A bridge that takes an event only once its id is in `taken` (what the layer reads from the agent's transcript). */
function bridge(name) {
  const a = harness(root, name);
  const taken = path.join(path.dirname(a.dir), "taken");
  fs.writeFileSync(taken, "");
  a.run();
  a.tell = `grep -qx "$HIRE_ID" '${taken}' || { echo "the bridge hasn't taken $HIRE_ID yet" >&2; exit 3; }; ` +
    `printf '%s|%s|%s\\n' "$HIRE_ID" "$HIRE_FROM" "$HIRE_TEXT" >> '${a.inbox}'`;
  a.take = (id) => fs.appendFileSync(taken, `${id}\n`);
  return a;
}
function fresh(name) {
  for (const n of Object.keys(store.load().hires)) store.update((d) => { delete d.hires[n]; });
  store.update((d) => { delete d.attention; });
  const h = herdr();
  const a = bridge(name);
  X.attach(h.sys, { name, dir: a.dir, config: a.config, status: a.status, tell: a.tell, where: "a chat bridge" });
  return { h, a };
}

test("toolkit#375 fila L1: a mention the agent hasn't taken waits; after 3 min its person is told why, once; taken, it is delivered", () => {
  const { h, a } = fresh("seo");
  const r = tell(h, "seo", "can you draft the post?", "buzz:npub1melissa", "e1");
  assert.equal(r.did, "queued");
  assert.equal(store.waiting("seo").length, 1);
  assert.match(get("seo").lastError, /hasn't taken e1 yet/);
  assert.deepEqual(att.tick(h.sys, at(60), { force: true }), [], "not yet");
  const log = att.tick(h.sys, at(181), { force: true });
  assert.ok(log.some((l) => /seo: stuck, 1 message not delivered/.test(l)), log.join("\n"));
  assert.match(get("seo").stuck.reason, /its tell command fails: tell failed: the bridge hasn't taken e1 yet/);
  assert.equal(h.notes.length, 1);
  att.tick(h.sys, at(600), { force: true });
  assert.equal(h.notes.length, 1, "once, not every pass");

  a.take("e1");
  assert.equal(A.reach(h.sys, "seo").did, "delivered");
  assert.equal(store.waiting("seo").length, 0);
  assert.match(a.got()[0], /^e1\|buzz:npub1melissa\|.*can you draft the post\?/);
  const log2 = att.tick(h.sys, at(620), { force: true });
  assert.equal(get("seo").stuck, null);
  assert.ok(log2.some((l) => /not stuck any more/.test(l)));
});

test("toolkit#375 fila L1: each message gets its own id and sender; the first not taken holds the ones behind it", () => {
  const { h, a } = fresh("seo");
  a.take("e12");
  tell(h, "seo", "first", "buzz:npub1percy", "e11");
  tell(h, "seo", "second", "buzz:npub1melissa", "e12");
  assert.equal(store.waiting("seo").length, 2, "e12 was taken, but e11 is ahead of it: the order holds");
  assert.deepEqual(a.got(), []);
  a.take("e11");
  assert.equal(A.reach(h.sys, "seo").did, "delivered");
  assert.deepEqual(a.got().map((l) => l.split("|").slice(0, 2).join("|")), ["e11|buzz:npub1percy", "e12|buzz:npub1melissa"],
    "one call per message: never a batch signed by its first sender");
});
