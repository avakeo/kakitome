import { render } from "preact";
import { App } from "./App";
import { tauriAutostart } from "./autostart";
import {
  createDesktopAccount,
  createDesktopApi,
  createDesktopImageSrc,
  createDesktopSyncDeps,
  DESKTOP_API_BASE,
  desktopVisibility,
} from "./desktop";
import { DesktopGate } from "./desktop-gate";
import { tauriDesktopSettings } from "./desktop-settings";
import { tauriBridge, tauriClipboard, tauriOpenExternal } from "./desktop-tauri";
import { Sync } from "./sync";

/**
 * デスクトップ用の画面。API の宛先と Bearer、blob: の画像、チケットの WebSocket を使う（T-95）。
 * 窓の表示と非表示は Rust から知らせてもらい、そのあいだだけ通信する（AC-14-6、AC-14-13）。
 * ログインはシステムのブラウザで行う（AC-14-7）。
 */
export function renderDesktop(root: HTMLElement): void {
  const bridge = tauriBridge();
  const config = { base: DESKTOP_API_BASE, bridge };
  // コピーは OS のクリップボードへ。リンクはシステムのブラウザで開く（AC-14-5、AC-14-11）
  const clipboard = tauriClipboard();
  render(
    <DesktopGate
      checkLogin={async () => {
        try {
          await bridge.accessToken();
          return true;
        } catch {
          return false;
        }
      }}
      login={() => bridge.login()}
      app={{
        sync: new Sync(createDesktopSyncDeps(config)),
        api: createDesktopApi(config),
        account: createDesktopAccount(config),
        imageSrc: createDesktopImageSrc(config),
        visibility: desktopVisibility(bridge),
        autostart: tauriAutostart,
        desktopSettings: tauriDesktopSettings(),
        clipboard,
        imageClipboard: clipboard,
        onOpenExternal: (url) => void tauriOpenExternal(url),
        settingsUrl: DESKTOP_API_BASE,
      }}
    />,
    root,
  );
}
