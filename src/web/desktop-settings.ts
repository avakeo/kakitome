import { invoke } from "@tauri-apps/api/core";

/**
 * デスクトップの端末ごとの設定（AC-14-16、AC-14-19）。サーバーには置かず、
 * Rust がアプリのデータの場所の settings.json に置く（design.md 14 章）。
 * キーは tauri-plugin-global-shortcut が読める形（`CommandOrControl+Shift+K` など）。
 */
export type DesktopSettings = {
  sendSlot: number;
  toggleShortcut: string;
  sendShortcut: string;
};

export type DesktopSettingsStore = {
  /** mac なら、キーを Cmd や Option で表示する。 */
  isMac: boolean;
  load(): Promise<DesktopSettings>;
  /** 保存できなければ、理由の文言で失敗する。Rust はそのとき前のキーのままにする。 */
  save(settings: DesktopSettings): Promise<DesktopSettings>;
};

export const SAME_SHORTCUT_MESSAGE = "2 つのショートカットキーに、同じキーは選べません";

/** Rust の命令を通して読み書きする。 */
export function tauriDesktopSettings(): DesktopSettingsStore {
  return {
    isMac: /Mac/i.test(navigator.userAgent),
    load: () => invoke<DesktopSettings>("get_desktop_settings"),
    save: (settings) => invoke<DesktopSettings>("set_desktop_settings", { settings }),
  };
}

type KeyLike = Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** キーの名前。英字、数字、F1〜F24、Space だけを受け付ける。 */
function keyName(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1] ?? null;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (code === "Space") return "Space";
  return null;
}

/**
 * 押したキーを、登録できる形の文字列にする。mac の Cmd と Windows の Ctrl は
 * `CommandOrControl` にする。Ctrl、Cmd、Alt のどれもないキーは、ふつうの入力を奪うので null。
 */
export function shortcutFromKey(event: KeyLike, isMac: boolean): string | null {
  const key = keyName(event.code);
  if (key === null) return null;
  const mods: string[] = [];
  if (isMac ? event.metaKey : event.ctrlKey) mods.push("CommandOrControl");
  if (isMac && event.ctrlKey) mods.push("Control");
  if (!isMac && event.metaKey) mods.push("Super");
  if (event.altKey) mods.push("Alt");
  if (mods.length === 0) return null;
  if (event.shiftKey) mods.push("Shift");
  return [...mods, key].join("+");
}

/** 画面に出すキーの名前（mac は Cmd・Option、Windows は Ctrl・Alt）。 */
export function formatShortcut(shortcut: string, isMac: boolean): string {
  const names: Record<string, string> = isMac
    ? { CommandOrControl: "Cmd", CmdOrCtrl: "Cmd", Control: "Ctrl", Super: "Cmd", Alt: "Option" }
    : { CommandOrControl: "Ctrl", CmdOrCtrl: "Ctrl", Control: "Ctrl", Super: "Win", Alt: "Alt" };
  return shortcut
    .split("+")
    .map((part) => names[part] ?? part)
    .join("+");
}
