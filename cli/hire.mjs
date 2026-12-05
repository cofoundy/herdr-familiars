#!/usr/bin/env node
// hire — named Claude Code agents that live in Herdr, sleep when they're done and wake when someone calls them.
import fs from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import * as store from "./store.mjs";
import * as R from "./rules.mjs";
import * as A from "./actions.mjs";
import * as attention from "./attention.mjs";
import { realSys } from "./herdr.mjs";

const HELP = `hire — Claude Code agents in Herdr with a name and a memory, asleep until there's work

  hire <name> --about "what it does" [--dir D] [-- <claude flags>]
                                        hire one: its own space, its face, its first hello
  hire tell <name> <message…>           write to it; asleep, it wakes up with your message
  hire alarm <name> --at <when> [msg]   wake it at a time (+30m, +2h, +1d, 09:30, ISO)
  hire sleep [--why W] [--note N] [--until <when>]
                                        (inside a hire) fall asleep when this turn ends
  hire wake <name>                      wake it now, by hand
  hire ls [--json]                      who exists, awake or asleep, and what wakes them
  hire adopt <name> [--about A]         this Claude Code session becomes a hire
  hire forget <name>                    remove it (its conversation stays in Claude Code)
  hire screen <name>                    its last screen before it fell asleep
  hire attend [hires|all]               who gets "needs you" and the usage-limit resume: hires, or every Claude
  hire attention [--json]               who needs you, what is stuck, which usage limits wait for their reset
  hire notify <text…>                   a system notification (what the daemon uses for stuck messages)
  hire webhook on [--port N] [--host H] | off   let anything POST /tell/<name>
  hire setup                            install the card into Herdr and the hire command
  hire daemon status|stop               the small process that rings alarms and puts hires to sleep
  (hire new <name> … works too)
`;

function parse(argv) {
  const pos = [], opt = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { rest.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) opt[k] = true; else { opt[k] = v; i++; }
    } else pos.push(a);
  }
  return { pos, opt, rest };
}

function line(f, now = new Date()) {
  const state = { awake: "awake", asleep: "💤 asleep", falling: "falling asleep", stopped: "stopped" }[f.state] ?? f.state;
  const next = R.nextAlarm(f);
  const bits = [state];
  if (f.why && f.state !== "awake") bits.push(`waits for: ${R.oneLine(f.why, 60)}`);
  if (next) bits.push(`⏰ ${R.shortTime(next.at, now)}`);
  const w = store.waiting(f.name).length;
  if (w) bits.push(`${w} message(s) waiting`);
  return `${f.name.padEnd(14)} ${bits.join(" · ")}${f.about ? `\n${"".padEnd(15)}${R.oneLine(f.about, 90)}` : ""}`;
}

function webhookUrl() {
  const w = store.config().webhook;
  return w ? `http://${w.host === "0.0.0.0" ? "<this machine>" : w.host || "127.0.0.1"}:${w.port}` : null;
}

async function daemonRun() {
  const sys = realSys;
  const { pid } = store.paths();
  const other = A.daemonPid();
  if (other && other !== process.pid) { console.log(`daemon already running (${other})`); return; }
  store.writeAtomic(pid, String(process.pid));
  A.log(`daemon ${process.pid} up`);
  const w = store.config().webhook;
  let server = null;
  if (w?.port && w?.token) {
    server = http.createServer((req, res) => webhook(sys, w, req, res));
    server.on("error", (e) => A.log(`webhook: ${e.message}`));
    server.listen(Number(w.port), w.host || "127.0.0.1", () => A.log(`webhook on ${w.host || "127.0.0.1"}:${w.port}`));
  }
  const bye = () => { try { if (fs.readFileSync(pid, "utf8").trim() === String(process.pid)) fs.rmSync(pid, { force: true }); } catch { /* */ } process.exit(0); };
  process.on("SIGTERM", bye);
  process.on("SIGINT", bye);
  let empty = 0;
  for (;;) {
    try {
      if (fs.readFileSync(pid, "utf8").trim() !== String(process.pid)) break; // another daemon took over
    } catch { break; }
    const db = store.load();
    const n = Object.keys(db.hires).length;
    empty = n || attention.wanted() ? 0 : empty + 1;
    if (empty > 150 && !server) break; // nobody to look after for 5 minutes
    if (n) for (const l of A.tick(sys)) A.log(l);
    for (const l of attention.tick(sys)) A.log(l);
    const busy = Object.values(db.hires).some((f) => f.state === "falling") || Object.keys(db.hires).some((k) => store.waiting(k).length);
    await new Promise((r) => setTimeout(r, busy ? 1000 : 2000));
  }
  A.log(`daemon ${process.pid} down`);
  bye();
}

function webhook(sys, w, req, res) {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, "http://x");
  const m = url.pathname.match(/^\/tell\/([a-z][a-z0-9-]{0,31})\/?$/);
  if (req.method !== "POST" || !m) return send(404, { error: "POST /tell/<name>" });
  const given = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "") || url.searchParams.get("token") || "";
  const ok = given.length === w.token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(w.token));
  if (!ok) return send(401, { error: "bad token" });
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 1_000_000) req.destroy(); });
  req.on("end", () => {
    let text = body, from = url.searchParams.get("from") || "webhook";
    try {
      const j = JSON.parse(body);
      if (j && typeof j === "object") { text = j.text ?? j.message ?? JSON.stringify(j); from = j.from ?? from; }
    } catch { /* plain text */ }
    try {
      const r = A.tell(sys, m[1], text, { from, kind: "webhook" });
      send(202, r);
    } catch (e) { send(e instanceof A.Oops ? 400 : 500, { error: e.message }); }
  });
}

/** Hire one: its own space, its name and what it does. */
function hireOne(sys, name, opt, rest) {
  const f = A.create(sys, { name, dir: opt.dir, about: typeof opt.about === "string" ? opt.about : "", flags: rest });
  console.log(`${f.name} is hired, in a space of its own (terminal ${f.terminal}). It will say hello, then fall asleep.\nWrite to it any time: hire tell ${f.name} "…"`);
  return 0;
}

async function main(argv) {
  const sys = realSys;
  const [cmd, ...more] = argv;
  const { pos, opt, rest } = parse(more);
  switch (cmd) {
    case undefined: case "help": case "--help": case "-h":
      console.log(HELP); return 0;
    case "--version": case "version":
      console.log(A.version()); return 0;
    case "new": {
      if (!pos[0]) throw new A.Oops("hire <name> --about \"...\" [--dir D]   (or: hire new <name>)");
      return hireOne(sys, pos[0], opt, rest);
    }
    case "tell": case "send": {
      const [name, ...words] = pos;
      if (!name) throw new A.Oops("hire tell <name> <message…>");
      let text = words.join(" ");
      if (!text && !process.stdin.isTTY) text = fs.readFileSync(0, "utf8");
      const r = A.tell(sys, name, text, { from: typeof opt.from === "string" ? opt.from : undefined });
      console.log({ woke: `${name} woke up with your message`, delivered: `${name} got it`, queued: `${name} is busy (${r.state}); it gets your message when its turn ends`, nothing: "nothing to send" }[r.did]);
      return 0;
    }
    case "alarm": {
      const [name, ...words] = pos;
      if (!name || typeof opt.at !== "string") throw new A.Oops("hire alarm <name> --at <when> [message]");
      const a = A.alarm(name, opt.at, words.join(" "));
      console.log(`⏰ ${name} · ${R.shortTime(a.at)} · ${a.text}`);
      return 0;
    }
    case "sleep": {
      const r = A.sleepRequest(sys, { why: opt.why === true ? "" : opt.why, note: opt.note === true ? "" : opt.note, until: typeof opt.until === "string" ? opt.until : undefined });
      const wakes = [`someone runs: hire tell ${r.name} "…"`];
      if (r.alarm) wakes.unshift(`its alarm at ${R.shortTime(r.alarm.at)}`);
      console.log(`${r.name} falls asleep as soon as this turn ends: end your turn now, with no more tool calls.\nIt wakes when ${wakes.join(", or ")}.${r.daemon ? "" : "\nWARNING: the hire daemon isn't running; run `hire daemon status`."}`);
      return 0;
    }
    case "wake": {
      if (!pos[0]) throw new A.Oops("hire wake <name>");
      const t = A.wake(sys, pos[0]);
      console.log(`${pos[0]} is awake (${t})`);
      return 0;
    }
    case "ls": {
      const db = store.load();
      const fs_ = Object.values(db.hires);
      if (opt.json) { console.log(JSON.stringify({ hires: fs_.map((f) => ({ ...f, waiting: store.waiting(f.name).length })), daemon: A.daemonPid() }, null, 2)); return 0; }
      if (!fs_.length) { console.log("No hires yet. Make one: hire new <name> --about \"what it does\""); return 0; }
      for (const f of fs_) console.log(line(f));
      if (!A.daemonPid()) console.log("\n(daemon not running: alarms won't ring. `hire daemon status` starts it)");
      return 0;
    }
    case "card": { // read by the card mod
      const f = store.load().hires[pos[0]];
      if (!f) { console.log(JSON.stringify({ missing: true, name: pos[0] })); return 0; }
      A.ensureDaemon();
      console.log(JSON.stringify(R.cardView(f, { face: A.faces(f.name).asleepRel, scene: A.scenes(f.name, f.about), waiting: store.waiting(f.name).length, webhook: webhookUrl() })));
      return 0;
    }
    case "roster": { // read by the sidebar mod
      const db = store.load();
      console.log(JSON.stringify({ hires: Object.values(db.hires).map((f) => R.rosterView(f, { face: A.faces(f.name), waiting: store.waiting(f.name).length })) }));
      return 0;
    }
    case "sidebar": {
      const r = A.sidebar(pos[0] !== "off");
      console.log(r.message);
      return r.ok ? 0 : 1;
    }
    case "screen": {
      const file = `${store.paths().screens}/${pos[0]}.txt`;
      if (!fs.existsSync(file)) throw new A.Oops(`hire: no screen saved for ${pos[0]}`);
      process.stdout.write(fs.readFileSync(file, "utf8"));
      return 0;
    }
    case "adopt": {
      if (!pos[0]) throw new A.Oops("hire adopt <name> [--about \"...\"]");
      const f = A.adopt(sys, { name: pos[0], about: typeof opt.about === "string" ? opt.about : "" });
      console.log(`This session is now ${f.name}. Others reach it with: hire tell ${f.name} "…". Put it to sleep with: hire sleep --why "…"`);
      return 0;
    }
    case "forget": case "rm": {
      if (!pos[0]) throw new A.Oops("hire forget <name>");
      A.forget(sys, pos[0]);
      console.log(`${pos[0]} is forgotten (its Claude Code conversation is still on disk)`);
      return 0;
    }
    case "webhook": {
      const c = store.config();
      if (pos[0] === "off") { delete c.webhook; store.saveConfig(c); A.stopDaemon(); A.ensureDaemon(); console.log("webhook off"); return 0; }
      if (pos[0] !== "on") { console.log(webhookUrl() ? `on: ${webhookUrl()} (token in ${store.paths().config})` : "off (hire webhook on)"); return 0; }
      c.webhook = { port: Number(opt.port || c.webhook?.port || 7717), host: typeof opt.host === "string" ? opt.host : c.webhook?.host || "127.0.0.1", token: c.webhook?.token || crypto.randomBytes(24).toString("hex") };
      store.saveConfig(c);
      A.stopDaemon();
      await new Promise((r) => setTimeout(r, 300));
      A.ensureDaemon();
      console.log(`webhook on: POST ${webhookUrl()}/tell/<name>\n\n  curl -X POST ${webhookUrl()}/tell/<name> -H "Authorization: Bearer ${c.webhook.token}" -d "the build is green"\n\nThe token is in ${store.paths().config}.`);
      return 0;
    }
    case "attend": {
      const c = store.config();
      if (pos[0] === "all" || pos[0] === "hires") { c.attend = pos[0]; store.saveConfig(c); if (pos[0] === "all") A.ensureDaemon(); }
      else if (pos[0]) throw new A.Oops("hire attend [hires|all]");
      console.log(`attend → ${attention.settings().attend === "all" ? "every Claude in Herdr" : "hires only"}`);
      return 0;
    }
    case "attention": {
      const db = store.load(), att = db.attention ?? { needs: {}, limits: {} };
      const stuck = Object.values(db.hires).filter((f) => f.stuck).map((f) => ({ name: f.name, ...f.stuck }));
      const view = { attend: attention.settings().attend, needsYou: Object.entries(att.needs ?? {}).map(([terminal, x]) => ({ terminal, ...x })),
        stuck, limits: Object.entries(att.limits ?? {}).map(([terminal, x]) => ({ terminal, ...x })) };
      if (opt.json) { console.log(JSON.stringify(view, null, 2)); return 0; }
      for (const x of view.needsYou) console.log(`❓ ${(x.name || x.tabName || x.terminal).padEnd(14)} ${x.question}`);
      for (const x of view.stuck) console.log(`⚠️  ${x.name.padEnd(14)} ${x.n} message(s) not delivered: ${x.reason}`);
      for (const x of view.limits) console.log(`⏳ ${x.terminal.padEnd(14)} usage limit, resets ${x.when}${x.done ? " (resumed)" : ""}`);
      if (!view.needsYou.length && !view.stuck.length && !view.limits.length) console.log("Nobody is waiting on you.");
      return 0;
    }
    case "notify": {
      const text = pos.join(" ");
      if (!text.trim()) throw new A.Oops("hire notify <text…>");
      return attention.notify(sys, text, typeof opt.title === "string" ? opt.title : undefined) ? 0 : 1;
    }
    case "setup":
      return A.setup(sys) ? 0 : 1;
    case "hook": { // Claude Code SessionStart: keep the card current and the daemon alive; never fails, prints nothing
      try {
        const inst = A.installedVersion();
        if (!inst || inst.version !== A.version() || inst.cli !== A.CLI) { A.setup(sys, { quiet: true }); A.paintLive(); } // a new version may draw new faces
        if (Object.keys(store.load().hires).length || attention.wanted()) A.ensureDaemon();
      } catch (e) { A.log(`hook: ${e.message}`); }
      return 0;
    }
    case "daemon": {
      if (pos[0] === "run") { await daemonRun(); return 0; }
      if (pos[0] === "stop") { const p = A.stopDaemon(); console.log(p ? `stopped ${p}` : "not running"); return 0; }
      if (pos[0] === "tick") { for (const l of [...A.tick(sys), ...attention.tick(sys, new Date(), { force: true })]) console.log(l); return 0; }
      const p = A.daemonPid() ?? A.ensureDaemon();
      console.log(`daemon running (pid ${p}) · log ${store.paths().log}`);
      return 0;
    }
    default:
      // `hire scout --about "…"`: a name with --about or --dir hires it (a typo of a command has neither)
      if (/^[a-z][a-z0-9-]*$/.test(cmd) && (typeof opt.about === "string" || typeof opt.dir === "string")) return hireOne(sys, cmd, opt, rest);
      console.error(`hire: no command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  if (e instanceof A.Oops) { console.error(e.message); process.exitCode = 1; }
  else { console.error(e?.stack ?? e); process.exitCode = 1; }
});
