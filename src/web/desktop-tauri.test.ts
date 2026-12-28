import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const imageClose = vi.fn(async () => {});
  return {
    openUrl: vi.fn(async (_url: string) => {}),
    writeText: vi.fn(async (_text: string) => {}),
    writeImage: vi.fn(async (_image: unknown) => {}),
    fromBytes: vi.fn(async (_bytes: Uint8Array) => ({ close: imageClose })),
    imageClose,
    invoke: vi.fn(async (_cmd: string, _args?: unknown) => undefined),
    listen: vi.fn(async () => () => {}),
  };
});

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: mocks.writeText,
  writeImage: mocks.writeImage,
}));
vi.mock("@tauri-apps/api/image", () => ({ Image: { fromBytes: mocks.fromBytes } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));

import {
  isOpenableUrl,
  tauriAppUpdate,
  tauriBridge,
  tauriClipboard,
  tauriOpenExternal,
  tauriPublish,
  tauriServer,
} from "./desktop-tauri";

describe("デスクトップのクリップボードと外のリンク（T-97）", () => {
  it("AC-14-5 テキストのコピーは、OS のクリップボードに入れる", async () => {
    const { writeText } = tauriClipboard();
    await writeText("こんにちは");
    expect(mocks.writeText).toHaveBeenCalledWith("こんにちは");
  });

  it("AC-14-5 画像のコピーは、PNG を読み直して OS のクリップボードに入れ、後片付けをする", async () => {
    const { write } = tauriClipboard();
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    await write(Promise.resolve(png));

    expect(mocks.fromBytes).toHaveBeenCalledTimes(1);
    const bytes = mocks.fromBytes.mock.calls[0]?.[0] as Uint8Array;
    expect(Array.from(bytes)).toEqual([137, 80, 78, 71]);
    expect(mocks.writeImage).toHaveBeenCalledTimes(1);
    expect(mocks.imageClose).toHaveBeenCalledTimes(1);
  });

  it("AC-14-11 外のリンクは、システムのブラウザで開く", async () => {
    await tauriOpenExternal("https://example.com/path?q=1");
    expect(mocks.openUrl).toHaveBeenCalledWith("https://example.com/path?q=1");
  });

  it("AC-14-11 開けるのは https、http、mailto だけにする", async () => {
    for (const url of ["https://a.example", "http://a.example", "mailto:x@example.com"]) {
      expect(isOpenableUrl(url)).toBe(true);
    }
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///etc/passwd",
      "tauri://localhost",
    ]) {
      expect(isOpenableUrl(url)).toBe(false);
      await expect(tauriOpenExternal(url)).rejects.toThrow();
    }
    expect(mocks.openUrl).not.toHaveBeenCalledWith("javascript:alert(1)");
  });

  it("AC-14-7 ログインは Rust の app_login に任せる", async () => {
    const bridge = tauriBridge();
    await bridge.login();
    expect(mocks.invoke).toHaveBeenCalledWith("app_login");
  });

  it("AC-14-10 確かめ直しは Rust の app_reauth にセッションの ID を渡す", async () => {
    const bridge = tauriBridge();
    await bridge.reauth("01JAPPSESSION");
    expect(mocks.invoke).toHaveBeenCalledWith("app_reauth", { sessionId: "01JAPPSESSION" });
  });
});

describe("デスクトップのつなぐサーバーと公開（T-103、T-105）", () => {
  it("AC-15-10、AC-15-12 つなぐサーバーは Rust の命令で読み書きする", async () => {
    const server = tauriServer();
    await server.address();
    await server.connect("https://kakitome.me.workers.dev");
    await server.forget();
    await server.updateNeed?.();
    expect(mocks.invoke.mock.calls.slice(-4)).toEqual([
      ["server_address"],
      ["connect_server", { address: "https://kakitome.me.workers.dev" }],
      ["forget_server"],
      ["server_update_need"],
    ]);
  });

  it("AC-15-2、AC-15-3 公開と、選んだアカウントは Rust の命令で渡す", async () => {
    const publish = tauriPublish();
    await publish.publish();
    await publish.chooseAccount("acc1");
    await publish.chooseAccount(null);
    expect(mocks.invoke.mock.calls.slice(-3)).toEqual([
      ["publish_server"],
      ["choose_account", { id: "acc1" }],
      ["choose_account", { id: null }],
    ]);
  });

  it("AC-14-14 アプリの更新は、Rust の命令で確かめて入れる", async () => {
    const updates = tauriAppUpdate();
    await updates.check();
    await updates.install();
    expect(mocks.invoke.mock.calls.slice(-2)).toEqual([
      ["check_app_update"],
      ["install_app_update"],
    ]);
  });

  it("T-108 更新は、更新の Rust の命令を呼ぶ", async () => {
    await tauriPublish("update").publish();
    expect(mocks.invoke.mock.calls.at(-1)).toEqual(["update_server"]);
  });

  it("AC-15-2 段階とアカウントの一覧は、Rust のイベントで受け取る", async () => {
    mocks.listen.mockClear();
    const publish = tauriPublish();
    const off = publish.onStage(() => {});
    publish.onAccounts(() => {});
    expect(mocks.listen.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      "kakitome://setup-stage",
      "kakitome://setup-accounts",
    ]);
    off();
  });
});
