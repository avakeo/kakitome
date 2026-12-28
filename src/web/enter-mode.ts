/** 入力欄の Enter の動き（AC-2-2、AC-12-6）。submit は Enter で追加、newline は Enter で改行。 */
export type EnterMode = "submit" | "newline";

export const ENTER_MODES: readonly [EnterMode, string][] = [
  ["submit", "Enter で追加、Shift+Enter で改行"],
  ["newline", "Enter で改行、Ctrl+Enter（Cmd+Enter）で追加"],
];

/** 端末ごとに、ブラウザに置く（サーバーには置かない。AC-12-6）。 */
const KEY = "kakitome.enter";

export function loadEnterMode(storage: Storage): EnterMode {
  try {
    return storage.getItem(KEY) === "newline" ? "newline" : "submit";
  } catch {
    return "submit";
  }
}

export function saveEnterMode(storage: Storage, mode: EnterMode): void {
  try {
    storage.setItem(KEY, mode);
  } catch {
    // プライベートブラウズなどで保存できなくても、画面は使える
  }
}

type KeyLike = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  keyCode: number;
};

/** そのキーで追加するか。日本語の変換を確定する Enter では追加しない（Safari は keyCode 229 で知らせる）。 */
export function isSubmitKey(event: KeyLike, mode: EnterMode): boolean {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return false;
  if (event.ctrlKey || event.metaKey) return true;
  return mode === "submit" && !event.shiftKey;
}
