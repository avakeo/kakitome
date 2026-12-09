import { render } from "preact";
import { App } from "./App";
import { tauriAutostart } from "./autostart";
import {
  createDesktopApi,
  createDesktopImageSrc,
  createDesktopSyncDeps,
  DESKTOP_API_BASE,
  desktopVisibility,
} from "./desktop";
import { tauriBridge, tauriClipboard, tauriOpenExternal } from "./desktop-tauri";
import { Sync } from "./sync";

/**
 * デスクトップ用の画面。API の宛先と Bearer、blob: の画像、チケットの WebSocket を使う（T-95）。
 * 窓の表示と非表示は Rust から知らせてもらい、そのあいだだけ通信する（AC-14-6、AC-14-13）。
 */
export function renderDesktop(root: HTMLElement): void {
  const bridge = tauriBridge();
  const config = { base: DESKTOP_API_BASE, bridge };
  // コピーは OS のクリップボードへ。リンクはシステムのブラウザで開く（AC-14-5、AC-14-11）
  const clipboard = tauriClipboard();
  render(
    <App
      sync={new Sync(createDesktopSyncDeps(config))}
      api={createDesktopApi(config)}
      imageSrc={createDesktopImageSrc(config)}
      visibility={desktopVisibility(bridge)}
      autostart={tauriAutostart}
      clipboard={clipboard}
      imageClipboard={clipboard}
      onOpenExternal={(url) => void tauriOpenExternal(url)}
    />,
    root,
  );
}
