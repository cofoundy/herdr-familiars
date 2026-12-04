// The card of a sleeping familiar (herdr-familiars). It takes the familiar's tab while it sleeps: no process,
// just who it is, what it waits for, what wakes it and where it left off. Enter (or typing) wakes it right here;
// h shows its last screen. The data comes from `familiar card <name> --json`.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, exec, appHome, props, nextCommand, readTextFile, watchFolder, run } from "herdr";
import { keyAction } from "./keys.js";

const REFRESH_MS = 20000;

export default class FamiliarCard extends View {
  init(p, cx) {
    this.name = (p ?? props() ?? {}).name;
    this.data = null;
    this.error = null;
    this.waking = false;
    this.h = cx.focus_handle();
    cx.spawn(async (cx) => {
      this.cli = await this.findCli();
      await this.read(cx);
      if (this.cli?.home) for (;;) { await watchFolder(this.cli.home); await this.read(cx); }
    });
    cx.timer.every(REFRESH_MS, (cx) => cx.spawn(async (cx) => this.read(cx)));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.h.focus();
        else if (c === "wake") this.wake(cx);
        cx.notify();
      }
    });
  }

  async findCli() {
    try { return JSON.parse((await readTextFile(`${appHome()}/data/familiars/cli.json`)) ?? "null"); } catch { return null; }
  }

  async familiar(args) {
    if (!this.cli) throw new Error("familiar isn't set up: run `familiar setup`");
    return exec(this.cli.node, [this.cli.cli, ...args], { timeout: 60000 });
  }

  async read(cx) {
    if (!this.name) { this.error = "no familiar name in this card's props"; cx.notify(); return; }
    try {
      const r = await this.familiar(["card", this.name]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || "familiar card failed").trim().split("\n").pop());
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
        const r = await this.familiar(["wake", this.name]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "couldn't wake it").trim().split("\n").pop());
      } catch (e) { this.error = String(e?.message ?? e); this.waking = false; }
      cx.notify();
    });
  }

  screen() {
    if (!this.cli) return;
    run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", 'exec "$0" "$1" screen "$2" | less -R', this.cli.node, this.cli.cli, this.name] });
  }

  key(e, cx) {
    const a = keyAction(e);
    if (a === "wake") this.wake(cx);
    else if (a === "screen") this.screen();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const d = this.data;
    const label = (s) => div().text_size(10.5).font_semibold().text_color(t.dim).child(s);
    const text = (s, c) => div().text_size(13).text_color(c ?? t.foreground).child(s);
    const section = (title, body) => v_flex().gap(4).child(label(title)).child(body);
    const button = (id, s, on) => div().id(id).h(28).px(12).flex().items_center().rounded(7).cursor_pointer()
      .bg(t.surface).border_1().border_color(t.border).text_size(12.5).text_color(t.foreground)
      .hover((x) => x.bg(t.selected)).on_click((_e, cx) => { on(cx); cx.notify(); }).child(s);

    // Centered when it fits; in a short pane (a split under it) it starts at the top and scrolls, never clipped.
    const tall = (this.size?.height ?? 0) >= 560;
    const root = v_flex().id("familiar-card").size_full().items_center().when(tall, (el) => el.justify_center())
      .overflow_y_scrollbar().p(tall ? 24 : 16).bg(t.background).text_color(t.foreground)
      .on_size_change((size, cx) => { if (Math.abs((this.size?.height ?? 0) - size.height) > 4) { this.size = size; cx.notify(); } })
      .track_focus(this.h).on_key_down((e, cx) => this.key(e, cx));
    if (!d) return root.child(text(this.error ?? "…", this.error ? t.blocked : t.dim));
    if (d.missing) return root.child(text(`${this.name} was forgotten. Close this pane whenever you like.`, t.dim));

    return root.child(v_flex().w(460).flex_none().gap(tall ? 16 : 10)
      .child(h_flex().gap(14).items_center()
        .child(d.face ? image(d.face).size(64).flex_none() : div().size(64))
        .child(v_flex().gap(3).min_w(0)
          .child(h_flex().gap(8).items_center()
            .child(div().text_size(19).font_semibold().child(d.name))
            .child(div().text_size(11.5).text_color(t.dim).child(this.waking ? "waking up…" : d.since ? `asleep since ${d.since}` : "asleep")))
          .when(Boolean(d.about), (el) => el.child(text(d.about, t.muted)))))
      .when(Boolean(d.why), (el) => el.child(section("WAITING FOR", text(d.why))))
      .child(section("WAKES WHEN", v_flex().gap(3).children(d.wakes.map((w, i) => text(w, i === 0 ? t.foreground : t.muted)))))
      .when(Boolean(d.note), (el) => el.child(section("LEFT OFF AT", text(d.note))))
      .when(d.waiting > 0, (el) => el.child(text(`${d.waiting} message${d.waiting === 1 ? "" : "s"} waiting: waking up…`, t.working)))
      .when(Boolean(this.error), (el) => el.child(text(this.error, t.blocked)))
      .child(h_flex().gap(8).pt(4)
        .child(button("familiar-wake", "⏎  Wake now", (cx) => this.wake(cx)))
        .child(button("familiar-screen", "h  Last screen", () => this.screen())))
      .child(div().text_size(11).text_color(t.dim).child("Asleep, it holds no memory and spends no tokens. Its whole conversation comes back when it wakes.")));
  }
}
