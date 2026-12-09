import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DesktopBridge } from "./desktop";

/** Rust が窓の表示と非表示を知らせるイベント（T-96 で送る）。 */
export const VISIBILITY_EVENT = "kakitome://visibility";

/**
 * Tauri の命令を通して、Rust の部分とやりとりする（design.md 14 章）。
 * アクセストークンは画面に置かず、API を呼ぶたびに受け取る。
 */
export function tauriBridge(): DesktopBridge {
  // 窓は起動直後は隠してある（T-96）。開くときに Rust が true を知らせる。
  let visible = false;
  const listeners = new Set<(visible: boolean) => void>();

  void listen<boolean>(VISIBILITY_EVENT, (event) => {
    visible = event.payload;
    for (const listener of listeners) listener(visible);
  });

  return {
    accessToken: (options) =>
      invoke<string>("app_access_token", { refresh: options?.refresh === true }),
    isVisible: () => visible,
    onVisibility(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
