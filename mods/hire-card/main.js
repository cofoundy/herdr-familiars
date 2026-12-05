// The card of a sleeping hire (herdr-hires). It takes the hire's tab while it sleeps: no process,
// just who it is, what it waits for, what wakes it and where it left off. Enter (or typing) wakes it right here;
// h shows its last screen. The data comes from `hire card <name> --json`.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, exec, appHome, props, nextCommand, readTextFile, watchFolder, run } from "herdr";
import { keyAction } from "./keys.js";

const REFRESH_MS = 20000;

export default class HireCard extends View {
  init(p, cx) {
    this.name = (p ?? props() ?? {}).name;
    this.data = null;
    this.error = null;
    this.waking = false;
    this.h = cx.focus_handle();
    // the message box: what you write wakes it with your message, and it answers you right here in its tab
    this.input = InputState.new({ placeholder: `Write to ${this.name ?? "it"}…  Enter sends and wakes it` });
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    cx.spawn(async (cx) => {
      this.cli = await this.findCli();
      await this.read(cx);
      if (this.cli?.home) for (;;) { await watchFolder(this.cli.home); await this.read(cx); }
    });
    cx.timer.every(REFRESH_MS, (cx) => cx.spawn(async (cx) => this.read(cx)));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.input.focus(); // focusing its pane puts you in its message box: typing writes to it
        else if (c === "wake") this.wake(cx);
        cx.notify();
      }
    });
  }

  async findCli() {
    try { return JSON.parse((await readTextFile(`${appHome()}/data/hires/cli.json`)) ?? "null"); } catch { return null; }
  }

  async hire(args) {
    if (!this.cli) throw new Error("hire isn't set up: run `hire setup`");
    return exec(this.cli.node, [this.cli.cli, ...args], { timeout: 60000 });
  }

  async read(cx) {
    if (!this.name) { this.error = "no hire name in this card's props"; cx.notify(); return; }
    try {
      const r = await this.hire(["card", this.name]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hire card failed").trim().split("\n").pop());
      this.data = JSON.parse(r.stdout);
      this.error = null;
    } catch (e) { this.error = String(e?.message ?? e); }
    cx.notify();
  }

  wake(cx) {
    if (this.waking || this.data?.missing) return;
    this.waking = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await this.hire(["wake", this.name]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "couldn't wake it").trim().split("\n").pop());
      } catch (e) { this.error = String(e?.message ?? e); this.waking = false; }
      cx.notify();
    });
  }

  send(cx) {
    const text = this.input.value().trim();
    if (!text) { this.wake(cx); return; } // Enter in an empty box wakes it by hand
    if (this.waking || this.data?.missing) return;
    this.waking = true;
    this.error = null;
    this.input.set_value("");
    this.input.blur();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await this.hire(["tell", this.name, text]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "couldn't send it").trim().split("\n").pop());
      } catch (e) { this.error = String(e?.message ?? e); this.waking = false; this.input.set_value(text); }
      cx.notify();
    });
  }

  screen() {
    if (!this.cli) return;
    run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", 'exec "$0" "$1" screen "$2" | less -R', this.cli.node, this.cli.cli, this.name] });
  }

  key(e, cx) {
    if (this.typing) return; // the box has the keyboard: its own keys, Enter included, are its
    const a = keyAction(e);
    if (a === "wake") this.wake(cx);
    else if (a === "type") { this.input.focus(); this.input.replace(e.key_char); }
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const d = this.data;
    const W = this.size?.width ?? 0, H = this.size?.height ?? 0;
    const root = div().id("hire-card").size_full().overflow_y_scrollbar().bg(t.background).text_color(t.foreground)
      .on_size_change((size, cx) => {
        if (Math.abs((this.size?.height ?? 0) - size.height) > 4 || Math.abs((this.size?.width ?? 0) - size.width) > 4) { this.size = size; cx.notify(); }
      })
      .track_focus(this.h).on_key_down((e, cx) => this.key(e, cx));
    const text = (s, c, size = 13) => div().text_size(size).text_color(c ?? t.foreground).child(s);
    if (!d) return root.child(div().p(24).child(text(this.error ?? "…", this.error ? t.blocked : t.dim)));
    if (d.missing) return root.child(div().p(24).child(text(`${this.name} was forgotten. Close this pane whenever you like.`, t.dim)));

    const color = d.color ?? t.accent;
    const wide = W >= 860;
    const label = (s) => div().text_size(10.5).font_semibold().text_color(t.dim).child(s);
    const section = (title, body) => v_flex().gap(7).child(label(title)).child(body);
    const icon = (file, c) => div().size(24).flex_none().rounded(6).bg(t.hover).flex().items_center().justify_center()
      .child(svg(`mods/hire-card/${file}.svg`).size(14).text_color(c));
    const chip = (file, body, strong) => h_flex().gap(10).items_center().min_w(0).px(10).py(6).rounded(9).border(1)
      .border_color(t.border).bg(t.background + "00")
      .child(icon(file, strong ? color : t.muted)).child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(body));
    const button = (id, s, key, primary, on) => h_flex().id(id).h(34).px(14).gap(8).items_center().rounded(9).cursor_pointer()
      .when(primary, (el) => el.bg(color).text_color("#0B1A2E").font_semibold())
      .when(!primary, (el) => el.bg(t.background + "00").border(1).border_color(t.border).text_color(t.foreground).hover((x) => x.bg(t.hover)))
      .on_click((_e, cx) => { on(cx); cx.notify(); })
      .child(div().text_size(13).child(s)).when(Boolean(key), (el) => el.child(div().text_size(11).opacity(0.65).child(key)));

    // the room: its picture, and the Zzz rising from the hire's head
    const sc = d.scene;
    // the room is the picture: as big as the pane lets it be, the details a narrow column beside it
    const infoW = wide ? Math.min(420, Math.max(320, W * 0.34)) : Math.min(500, W - 64);
    const sceneW = sc ? (wide ? Math.max(260, Math.min(W - infoW - 96, (H - 32) * sc.ratio, 820)) : Math.max(220, Math.min(W - 48, 420))) : 0;
    const sceneH = sc ? sceneW / sc.ratio : 0;
    const z = (dx, size, period, rise) => div().absolute().left(dx).top(0).text_size(size).font_semibold().text_color(color)
      .loop("top", { from: 0, to: -rise, period, easing: "ease-in-out" }).loop("opacity", { from: 0.15, to: 1, period: period / 2 }).child("z");
    const room = sc && div().relative().w(sceneW).h(sceneH).flex_none()
      .child(image(sc.rel).absolute().left(0).top(0).w(sceneW).h(sceneH))
      .when(!this.waking, (el) => el.child(div().absolute().left(sc.head[0] * sceneW).top(sc.head[1] * sceneH).w(0).h(0)
        .child(z(0, 18, 2600, 12)).child(z(16, 25, 3200, 16)).child(z(36, 33, 3800, 22))));

    const status = this.waking ? "Waking up…" : d.since ? `Asleep since ${d.since}` : "Asleep";
    const alarms = d.alarms ?? [];
    const lines = d.lines ?? [];
    const info = v_flex().w(infoW).flex_none().gap(14)
      .child(v_flex().gap(8)
        .child(h_flex().gap(12).items_center()
          .child(div().text_size(26).font_semibold().child(d.name))
          .child(div().px(10).py(3).rounded(999).bg(color + "24").border(1).border_color(color + "55").text_size(12).text_color(t.foreground).child(status)))
        .when(Boolean(d.about), (el) => el.child(text(d.about, t.muted, 13.5))))
      .child(h_flex().gap(8).items_center()
        .child(Input.new(this.input).flex_1().min_w(0).h(40).px(12).rounded(10).border_1().border_color(color + "88").bg(color + "10").text_size(13.5).text_color(t.foreground))
        .child(button("hire-send", "Send", "⏎", true, (cx) => (this.input.value().trim() ? this.send(cx) : this.wake(cx)))))
      .when(Boolean(d.why) || lines.length > 0, (el) => el.child(section("WAITING FOR", v_flex().gap(4)
        .when(Boolean(d.why), (x) => x.child(text(d.why, t.foreground, 13.5)))
        // lines a layer above leaves in card/<name>.txt (who it listens to, on which channel, what is pending)
        .children(lines.map((l) => text(l, t.muted, 12.5)))
        .when(d.moreLines > 0, (x) => x.child(text(`and ${d.moreLines} more`, t.dim, 12))))))
      .child(section("WAKES WHEN", v_flex().gap(6)
        .children(alarms.map((a) => chip("alarm", `${a.at}${a.text ? ` · ${a.text}` : ""}`, true)))
        .child(chip("mail", "Someone writes to it, here or from another hire", false))
        .when(Boolean(d.webhook), (el) => el.child(chip("bolt", `A webhook hits · POST ${d.webhook}`, false)))))
      .when(Boolean(d.note), (el) => el.child(section("LEFT OFF AT",
        div().px(12).py(9).rounded(8).bg(color + "10").border(1).border_color(color + "40").text_size(12.5).text_color(t.muted).child(d.note))))
      .when(d.waiting > 0, (el) => el.child(text(`${d.waiting} message${d.waiting === 1 ? "" : "s"} waiting: waking up…`, t.working)))
      .when(Boolean(this.error), (el) => el.child(text(this.error, t.blocked)))
      .child(h_flex().gap(10)
        .child(button("hire-wake", "Just wake it", "", false, (cx) => this.wake(cx)))
        .child(button("hire-screen", "See its last screen", "", false, () => this.screen())))
      .child(text("Asleep: no process, zero tokens. Its whole conversation comes back when it wakes.", t.dim, 11.5));

    const body = wide
      // the room stays centered in the pane; the text beside it scrolls when the pane is short
      ? h_flex().w_full().min_h(H).items_center().justify_center().gap(40).px(28).py(24).when(Boolean(room), (el) => el.child(room)).child(info)
      : v_flex().w_full().items_center().gap(16).px(24).py(20).when(Boolean(room), (el) => el.child(room)).child(info);
    return root.child(body);
  }
}
