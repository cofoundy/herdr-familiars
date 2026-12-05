// Opening hours a person and the engine read the same way: «L-V 09:00-20:00 America/Lima», «Mon-Fri 09:00-13:00;
// Mon-Fri 14:00-18:00 Europe/London», «L-D 00:00-24:00 UTC». Days are L M X J V S D (Spanish) or Mon…Sun, as ranges
// («L-V», «Fri-Mon» crosses Sunday) or lists («L,X,V»); spans are HH:MM-HH:MM (24:00 counts); the IANA zone goes last.
// Each edge is built on the zone's wall clock, so a daylight-saving change moves the window. No holidays.
// Ported from cofoundy-toolkit skills/whatsapp/scripts/habiles.py (parse_horario, en_horario, vence) for toolkit#375
// row 16 (horario_espera, diferido).
import { Oops } from "./oops.mjs";

const ES = "LMXJVSD"; // Monday = 0 … Sunday = 6
const EN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function day(token, spec) {
  const t = token.trim();
  if (t.length === 1 && ES.includes(t.toUpperCase())) return ES.indexOf(t.toUpperCase());
  const i = EN.indexOf(t.toLowerCase().slice(0, 3));
  if (t.length >= 3 && i >= 0 && ("monday tuesday wednesday thursday friday saturday sunday".split(" ")[i].startsWith(t.toLowerCase()))) return i;
  throw new Oops(`hire: I can't read the days «${spec}» (L M X J V S D or Mon…Sun, e.g. L-V or Mon-Fri)`);
}

function days(spec) {
  const out = [];
  for (const item of spec.split(",")) {
    const ends = item.split("-");
    if (ends.length > 2) throw new Oops(`hire: I can't read the days «${spec}»`);
    let i = day(ends[0], spec);
    const j = day(ends.at(-1), spec);
    out.push(i);
    while (i !== j) { i = (i + 1) % 7; out.push(i); }
  }
  return out;
}

/** «L-V 09:00-18:00 America/Lima» → {text, zone, windows: {weekday: [[fromMin, toMin], …]}}. Oops if any part can't
 * be read: half a schedule would hold messages at the wrong time. */
export function parseHours(text) {
  const s = String(text ?? "").trim();
  const cut = s.lastIndexOf(" ");
  if (cut < 0) throw new Oops(`hire: the hours «${s}» have no time zone (e.g. «L-V 09:00-18:00 America/Lima»)`);
  const body = s.slice(0, cut), zone = s.slice(cut + 1);
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { throw new Oops(`hire: unknown time zone «${zone}»`); }
  const spans = {};
  for (const seg of body.split(";")) {
    const m = seg.trim().match(/^([A-Za-z,-]+)\s+(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) throw new Oops(`hire: I can't read «${seg.trim()}» (write it like L-V 09:00-18:00)`);
    const a = Number(m[2]) * 60 + Number(m[3]), b = Number(m[4]) * 60 + Number(m[5]);
    if (Math.max(Number(m[3]), Number(m[5])) > 59 || !(a >= 0 && a < b && b <= 1440)) throw new Oops(`hire: wrong times in «${seg.trim()}»`);
    for (const d of days(m[1])) (spans[d] ??= []).push([a, b]);
  }
  const windows = {};
  for (const [d, list] of Object.entries(spans)) { // overlapping spans join: an hour never counts twice
    const joined = [];
    for (const [a, b] of list.sort((x, y) => x[0] - y[0])) {
      if (joined.length && a <= joined.at(-1)[1]) joined.at(-1)[1] = Math.max(joined.at(-1)[1], b);
      else joined.push([a, b]);
    }
    windows[d] = joined;
  }
  return { text: s, zone, windows };
}

// ── wall clock ↔ instant, with Intl (no fixed offsets) ──
const fmts = new Map();
function parts(ms, zone) {
  let f = fmts.get(zone);
  if (!f) fmts.set(zone, f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  return p;
}
const offset = (ms, zone) => { const p = parts(ms, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };

/** The instant of a wall-clock minute of a local date in the zone (minutes may be 1440: the next midnight). */
export function zoned(y, mo, d, minutes, zone) {
  const guess = Date.UTC(y, mo - 1, d, 0, minutes);
  let t = guess - offset(guess, zone);
  const o2 = offset(t, zone);
  if (guess - o2 !== t) t = guess - o2; // across a daylight-saving change
  return t;
}

/** The local date (and weekday, Monday = 0) of an instant in the zone. */
function localDate(ms, zone) {
  const p = parts(ms, zone);
  return { y: p.year, mo: p.month, d: p.day, wd: (new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() + 6) % 7 };
}

function* windowsFrom(ms, h, days_ = 15) {
  const L = localDate(ms, h.zone);
  for (let k = -1; k < days_; k++) {
    const base = new Date(Date.UTC(L.y, L.mo - 1, L.d + k));
    const wd = (base.getUTCDay() + 6) % 7;
    for (const [a, b] of h.windows[wd] ?? []) {
      yield [zoned(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), a, h.zone), zoned(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), b, h.zone)];
    }
  }
}

/** Does the instant fall inside the hours? */
export function inHours(t, h) {
  const ms = +t;
  for (const [a, b] of windowsFrom(ms, h, 1)) if (a <= ms && ms < b) return true;
  return false;
}

/** The next instant the hours open: `t` itself when inside them. null when they have no days at all. */
export function nextOpen(t, h) {
  const ms = +t;
  let best = null;
  for (const [a, b] of windowsFrom(ms, h, 15)) {
    if (b <= ms) continue;
    const at = Math.max(a, ms);
    if (best === null || at < best) best = at;
  }
  return best === null ? null : new Date(best);
}
