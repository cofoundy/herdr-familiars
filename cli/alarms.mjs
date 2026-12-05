// Alarms without a race. The daemon consumes only the alarms that are due, by id, under the lock, and posts each as a
// message in the same step: an alarm a hire set during the pass is never overwritten (#423), and one alarm is never
// posted twice (its message id is the alarm's). A due alarm waits in the inbox like any message, so if the hire is
// waking it travels with that wake instead of ringing on its own. Ported from cofoundy-toolkit sesiones.py (toque,
// toque_siguiente, que_toque; the consume-if-unchanged step of `ciclo`).
import crypto from "node:crypto";
import * as store from "./store.mjs";
import * as R from "./rules.mjs";
import * as SG from "./sign.mjs";

const idOf = (a) => a.id || crypto.createHash("sha1").update(`${a.at}|${a.text ?? ""}`).digest("hex").slice(0, 8);

/** Ring what is due for one hire. → the alarms that rang */
export function ringDue(name, now = new Date()) {
  return store.update((db) => {
    const f = db.hires[name];
    if (!f) return [];
    const due = (f.alarms ?? []).filter((a) => a.at && new Date(a.at) <= now);
    if (!due.length) return [];
    const gone = new Set(due.map(idOf));
    f.alarms = (f.alarms ?? []).filter((a) => !gone.has(idOf(a)));
    for (const a of due) store.post(name, { id: `alarm-${idOf(a)}`, from: "alarm", kind: "alarm", text: a.text || "wake up" });
    return due;
  });
}

/** For a delivery that carries an alarm: the alarms still ahead, so the hire doesn't set them again (#386).
 * English unless config `alarm_note` (a template with {list}) says otherwise; a plain hire gets it only with that key. */
export function stillSet(f, { now = new Date(), cfg = {}, plain = false } = {}) {
  const ahead = R.alarmsOf(f).filter((a) => new Date(a.at) > now);
  if (!ahead.length) return "";
  const lang = cfg.sign?.lang === "es" ? "es" : "en";
  const list = ahead.map((a) => `⏰ ${SG.whenText(a.at, now, lang)}${a.text ? ` · ${R.oneLine(a.text, 80)}` : ""}`).join("; ");
  if (typeof cfg.alarm_note === "string") return cfg.alarm_note.replaceAll("{list}", list);
  return plain ? "" : `Your other alarms are still set (don't set them again): ${list}.`;
}
