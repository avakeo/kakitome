import { describe, expect, it } from "vitest";
import { formatShortcut, shortcutFromKey } from "./desktop-settings";

function key(code: string, mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>> = {}) {
  return {
    code,
    metaKey: mods.meta === true,
    ctrlKey: mods.ctrl === true,
    altKey: mods.alt === true,
    shiftKey: mods.shift === true,
  };
}

describe("ショートカットキーの読み取り（T-110）", () => {
  it("AC-14-19 mac の Cmd と Windows の Ctrl は、どちらも CommandOrControl にする", () => {
    expect(shortcutFromKey(key("KeyK", { meta: true, shift: true }), true)).toBe(
      "CommandOrControl+Shift+K",
    );
    expect(shortcutFromKey(key("KeyK", { ctrl: true, shift: true }), false)).toBe(
      "CommandOrControl+Shift+K",
    );
    expect(shortcutFromKey(key("Digit3", { alt: true }), false)).toBe("Alt+3");
    expect(shortcutFromKey(key("F5", { ctrl: true, meta: true }), true)).toBe(
      "CommandOrControl+Control+F5",
    );
  });

  it("AC-14-19 Ctrl、Cmd、Alt のないキーや、修飾キーだけの押下は受け付けない", () => {
    expect(shortcutFromKey(key("KeyK"), true)).toBeNull();
    expect(shortcutFromKey(key("KeyK", { shift: true }), false)).toBeNull();
    expect(shortcutFromKey(key("ShiftLeft", { shift: true, meta: true }), true)).toBeNull();
    expect(shortcutFromKey(key("Enter", { ctrl: true }), false)).toBeNull();
  });

  it("AC-14-19 キーを、mac は Cmd・Option、Windows は Ctrl・Alt で表示する", () => {
    expect(formatShortcut("CommandOrControl+Shift+K", true)).toBe("Cmd+Shift+K");
    expect(formatShortcut("CommandOrControl+Shift+K", false)).toBe("Ctrl+Shift+K");
    expect(formatShortcut("Alt+Shift+M", true)).toBe("Option+Shift+M");
  });
});
