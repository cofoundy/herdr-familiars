// A desktop notification for the person: macOS (osascript) or Linux (notify-send). Never throws.
import os from "node:os";

export function notify(sys, title, body = "") {
  const t = String(title ?? "").slice(0, 120), b = String(body ?? "").slice(0, 240);
  try {
    if (os.platform() === "darwin") {
      const q = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      return sys.exec("osascript", ["-e", `display notification ${q(b)} with title ${q(t)}`]).code === 0;
    }
    return sys.exec("notify-send", [t, b]).code === 0;
  } catch { return false; }
}
