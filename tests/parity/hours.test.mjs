// toolkit#375 fila 16 · Hours per listen: out of a listen's hours an event waits in the queue for the opening (it
// doesn't wake its hire, and it isn't "stuck"), --urgent goes in at once and takes the held ones with it, and new
// hours on the listen move what is held (open now → now). The schedule reads like the toolkit's habiles.py
// («L-V 09:00-18:00 America/Lima», spans with «;», the zone's wall clock across daylight saving). Reproduces
// cofoundy-toolkit sesiones.py horario_espera, habiles, diferido, _cola, texto_sordo (and habiles.py parse_horario,
// en_horario, vence).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { freshHome, herdrPlus, putToSleep } from "./herdr-plus.mjs";

const root = freshHome();
const A = await import("../../cli/actions.mjs");
const store = await import("../../cli/store.mjs");
const LS = await import("../../cli/listens.mjs");
const P = await import("../../cli/plug.mjs");
const HR = await import("../../cli/hours.mjs");
const att = await import("../../cli/attention.mjs");
const get = (n) => store.load().hires[n];
const at = (s) => new Date(s);
const LIMA = "L-V 09:00-20:00 America/Lima";
const SAT = at("2026-12-05T15:00:00Z"); // Saturday 10:00 in Lima
const MON_OPEN = "2026-12-07T14:00:00.000Z"; // Monday 09:00 in Lima

function fresh(name) {
  store.saveConfig({ machine: "mac" });
  fs.rmSync(LS.file(), { force: true });
  for (const n of Object.keys(store.load().hires)) store.update((d) => { delete d.hires[n]; });
  const h = herdrPlus();
  A.create(h.sys, { name, dir: root });
  return h;
}

test("the schedule: Spanish or English days, spans, the zone's wall clock (daylight saving), and nothing half read", () => {
  const h = HR.parseHours(LIMA);
  assert.equal(HR.inHours(at("2026-12-04T15:00:00Z"), h), true, "Friday 10:00 Lima");
  assert.equal(HR.inHours(SAT, h), false);
  assert.equal(HR.nextOpen(SAT, h).toISOString(), MON_OPEN);
  assert.equal(HR.nextOpen(at("2026-12-04T02:00:00Z"), h).toISOString(), "2026-12-04T14:00:00.000Z", "Thursday 21:00 → Friday 09:00");
  const lon = HR.parseHours("Mon-Fri 09:00-13:00; Mon-Fri 14:00-17:00 Europe/London");
  assert.equal(HR.nextOpen(at("2026-03-28T12:00:00Z"), lon).toISOString(), "2026-03-30T08:00:00.000Z", "after the clocks go forward: 09:00 BST");
  assert.equal(HR.inHours(at("2026-03-27T13:30:00Z"), lon), false, "the lunch gap");
  assert.equal(HR.nextOpen(at("2026-03-27T13:30:00Z"), lon).toISOString(), "2026-03-27T14:00:00.000Z");
  assert.equal(HR.inHours(at("2026-12-06T23:59:00Z"), HR.parseHours("L-D 00:00-24:00 UTC")), true);
  assert.equal(HR.inHours(at("2026-12-06T12:00:00Z"), HR.parseHours("V-L 08:00-18:00 UTC")), true, "V-L crosses Sunday");
  for (const bad of ["L-V 9-18 America/Lima", "L-V 09:00-18:00", "L-V 09:00-18:00 Mars/Base", "Q-V 09:00-18:00 UTC", "L-V 18:00-09:00 UTC"]) {
    assert.throws(() => HR.parseHours(bad), /hire:/, bad);
  }
});

test("out of hours an event waits for the opening: no wake, not stuck; at the opening it wakes and goes in", () => {
  const h = fresh("pm");
  putToSleep(A, store, h, "pm");
  LS.listen("pm", { from: "wsp:51987", why: "the quote", hours: LIMA, now: SAT });
  const r = P.event({ from: "wsp:51987", text: "una pregunta para el lunes", now: SAT });
  assert.equal(r.after, MON_OPEN);
  assert.equal(store.waiting("pm", { now: SAT }).length, 0, "not on its way yet");
  assert.equal(store.waiting("pm", { all: true }).length, 1, "but kept");
  A.tick(h.sys, SAT);
  A.tick(h.sys, new Date(+SAT + 3600e3));
  assert.equal(get("pm").state, "asleep", "it doesn't wake on a Saturday");
  att.tick(h.sys, new Date(+SAT + 3600e3), { force: true });
  assert.equal(get("pm").stuck ?? null, null, "held for its opening is not stuck");
  assert.equal(P.lsView(get("pm")).messages.length, 1, "ls --json still shows it");
  A.tick(h.sys, at(MON_OPEN));
  assert.equal(get("pm").state, "waking", "Monday 09:00: it wakes");
  h.idle(get("pm").terminal);
  A.tick(h.sys, at(MON_OPEN));
  assert.match(h.sent.at(-1)[1], /una pregunta para el lunes/);
  A.forget(h.sys, "pm");
});

test("--urgent goes in at once, and what was held goes with it", () => {
  const h = fresh("pm");
  putToSleep(A, store, h, "pm");
  LS.listen("pm", { from: "ana", hours: LIMA, now: SAT });
  P.event({ from: "ana", text: "cuando puedas", now: SAT });
  const u = P.event({ from: "ana", text: "¡se cayó la web!", urgent: true, now: SAT });
  assert.equal(u.after, null);
  assert.equal(store.waiting("pm", { now: SAT }).length, 2, "the urgent one makes the held one due too");
  A.tick(h.sys, SAT);
  h.idle(get("pm").terminal);
  A.tick(h.sys, SAT);
  const typed = h.sent.at(-1)[1];
  assert.ok(/cuando puedas/.test(typed) && /se cayó la web/.test(typed), typed);
  A.forget(h.sys, "pm");
});

test("new hours on the listen move what is held: open now, it goes now", () => {
  const h = fresh("pm");
  putToSleep(A, store, h, "pm");
  LS.listen("pm", { from: "ana", hours: LIMA, now: SAT });
  P.event({ from: "ana", text: "sábado", now: SAT });
  assert.equal(store.waiting("pm", { now: SAT }).length, 0);
  const r = LS.listen("pm", { from: "ana", hours: "L-D 00:00-24:00 America/Lima", now: SAT });
  assert.equal(r.state, "renewed");
  assert.equal(store.waiting("pm", { now: SAT }).length, 1, "24/7 now: no longer held for Monday (ProtoLab, 2026-11-21)");
  A.forget(h.sys, "pm");
});

test("a listen without hours, or with unreadable stored hours, never holds (better too early than never)", () => {
  assert.equal(LS.heldUntil({ hours: null }, SAT), null);
  assert.equal(LS.heldUntil({ hours: "nonsense" }, SAT), null);
  assert.equal(LS.heldUntil({ hours: LIMA }, SAT), MON_OPEN);
  assert.equal(LS.heldUntil({ hours: LIMA }, SAT, true), null, "urgent");
});
