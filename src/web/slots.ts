/** スロットの数と色（AC-1-1）。色は、明るい背景でも暗い背景でも見分けやすいものにした。 */
export const SLOT_COUNT = 7;
export const SLOT_COLORS: readonly string[] = [
  "rgb(239, 68, 68)",
  "rgb(249, 115, 22)",
  "rgb(234, 179, 8)",
  "rgb(34, 197, 94)",
  "rgb(14, 165, 233)",
  "rgb(99, 102, 241)",
  "rgb(217, 70, 239)",
];

type SlotKey = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "isComposing" | "keyCode"
>;

/**
 * Shift+Tab か Ctrl+Tab なら右隣、Ctrl+Shift+Tab なら左隣のスロット。ほかのキーなら null（AC-1-7）。
 * 日本語の変換中の Shift+Tab は、候補を選ぶのに使うので null。
 */
export function slotFromKey(event: SlotKey, current: number): number | null {
  if (event.key !== "Tab" || event.altKey || event.metaKey) return null;
  if (event.isComposing || event.keyCode === 229) return null;
  if (!event.ctrlKey && !event.shiftKey) return null;
  const step = event.ctrlKey && event.shiftKey ? SLOT_COUNT - 1 : 1;
  return (current + step) % SLOT_COUNT;
}

const KEY = "kakitome.slot";

/** 最後に開いたスロットを読む（AC-1-4）。読めない、おかしい値のときは 0。 */
export function loadSlot(storage: Storage): number {
  try {
    const value = Number(storage.getItem(KEY));
    return Number.isInteger(value) && value >= 0 && value < SLOT_COUNT ? value : 0;
  } catch {
    return 0;
  }
}

export function saveSlot(storage: Storage, slot: number): void {
  try {
    storage.setItem(KEY, String(slot));
  } catch {
    // プライベートブラウズなどで保存できなくても、画面は使える
  }
}
