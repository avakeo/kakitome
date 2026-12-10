import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Image } from "@tauri-apps/api/image";
import {
  writeImage as writeImageToClipboard,
  writeText as writeTextToClipboard,
} from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { DesktopBridge } from "./desktop";
import type { ServerBridge } from "./desktop-root";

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
    // ログインと確かめ直しは、Rust がシステムのブラウザを開いて受け付ける（AC-14-7、AC-14-10）
    login: () => invoke<void>("app_login"),
    reauth: (sessionId) => invoke<void>("app_reauth", { sessionId }),
  };
}

/** テキストと画像を、OS のクリップボードに入れる（AC-14-5）。 */
export function tauriClipboard(): {
  writeText(text: string): Promise<void>;
  write(png: Promise<Blob>): Promise<void>;
} {
  return {
    writeText: (text) => writeTextToClipboard(text),
    write: async (png) => {
      const blob = await png;
      // PNG のバイト列を Rust で読み直してから、クリップボードに入れる
      const image = await Image.fromBytes(new Uint8Array(await blob.arrayBuffer()));
      try {
        await writeImageToClipboard(image);
      } finally {
        await image.close().catch(() => {});
      }
    },
  };
}

/** システムのブラウザで開ける種類。https、http、mailto だけ（design.md 14 章）。 */
const OPENABLE = /^(https?:|mailto:)/i;

export function isOpenableUrl(url: string): boolean {
  return OPENABLE.test(url.trim());
}

/** 外のリンクを、システムのブラウザで開く（AC-14-11）。 */
export async function tauriOpenExternal(url: string): Promise<void> {
  if (!isOpenableUrl(url)) throw new Error("このリンクは開けません");
  await openUrl(url.trim());
}

/** つなぐサーバーのアドレスを、Rust の部分に置く（design.md 15 章）。 */
export function tauriServer(): ServerBridge {
  return {
    address: () => invoke<string | null>("server_address"),
    connect: (address) => invoke<string>("connect_server", { address }),
    forget: () => invoke<void>("forget_server"),
  };
}
