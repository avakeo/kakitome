import { render } from "preact";
import { useMemo } from "preact/hooks";
import { App } from "./App";
import { tauriAutostart } from "./autostart";
import { AppUpdate } from "./components/AppUpdate";
import { Publish } from "./components/Publish";
import { QrCode } from "./components/QrCode";
import {
  createDesktopAccount,
  createDesktopApi,
  createDesktopImageSrc,
  createDesktopSyncDeps,
  type DesktopBridge,
  desktopVisibility,
} from "./desktop";
import { DesktopGate } from "./desktop-gate";
import { DesktopRoot } from "./desktop-root";
import {
  tauriAppUpdate,
  tauriBridge,
  tauriClipboard,
  tauriOpenExternal,
  tauriPublish,
  tauriServer,
} from "./desktop-tauri";
import { Sync } from "./sync";

/** つないだサーバーのメモの画面。サーバーを変えたら作り直す（AC-15-12）。 */
function Board({
  address,
  bridge,
  changeServer,
}: {
  address: string;
  bridge: DesktopBridge;
  changeServer: () => void;
}) {
  // 同期や API は、つなぐサーバーごとに 1 回だけ作る
  const app = useMemo(() => {
    const config = { base: address, bridge };
    // コピーは OS のクリップボードへ。リンクはシステムのブラウザで開く（AC-14-5、AC-14-11）
    const clipboard = tauriClipboard();
    return {
      sync: new Sync(createDesktopSyncDeps(config)),
      api: createDesktopApi(config),
      account: createDesktopAccount(config),
      imageSrc: createDesktopImageSrc(config),
      visibility: desktopVisibility(bridge),
      autostart: tauriAutostart,
      clipboard,
      imageClipboard: clipboard,
      onOpenExternal: (url: string) => void tauriOpenExternal(url),
      settingsUrl: address,
      server: { address, onChange: changeServer, qr: () => <QrCode url={`${address}/`} /> },
    };
  }, [address, bridge, changeServer]);
  return (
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
      app={app}
    />
  );
}

/**
 * デスクトップ用の画面。API の宛先と Bearer、blob: の画像、チケットの WebSocket を使う（T-95）。
 * 窓の表示と非表示は Rust から知らせてもらい、そのあいだだけ通信する（AC-14-6、AC-14-13）。
 * ログインはシステムのブラウザで行う（AC-14-7）。つなぐサーバーは Rust の部分に置く（T-103）。
 */
export function renderDesktop(root: HTMLElement): void {
  const bridge = tauriBridge();
  const server = tauriServer();
  const publish = tauriPublish();
  const update = tauriPublish("update");
  const appUpdate = tauriAppUpdate();
  render(
    <>
      {/* 新しい版の知らせは、どの画面でも出す（AC-14-14） */}
      <AppUpdate bridge={appUpdate} />
      <DesktopRoot
        server={server}
        publish={(done, cancel) => (
          <Publish
            bridge={publish}
            onDone={done}
            onCancel={cancel}
            doneExtra={(address) => <QrCode url={`${address}/`} />}
          />
        )}
        update={(done, cancel) => (
          <Publish mode="update" bridge={update} onDone={done} onCancel={cancel} />
        )}
        board={(address, changeServer) => (
          <Board key={address} address={address} bridge={bridge} changeServer={changeServer} />
        )}
      />
    </>,
    root,
  );
}
