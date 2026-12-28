import { fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { MIB } from "../../domain/validation";
import type { Autostart } from "../autostart";
import type { DesktopSettings, DesktopSettingsStore } from "../desktop-settings";
import { formatDateTime } from "../format";
import { fakeAccount, reauthFirst } from "../test/fake-account";
import { NOW } from "../test/items";
import { Settings } from "./Settings";

function show(
  account = fakeAccount(),
  options: {
    autostart?: Autostart;
    onOpenPasskeyInBrowser?: (() => void) | undefined;
    server?: { address: string; onChange: () => void; qr?: () => preact.ComponentChildren };
    desktopSettings?: DesktopSettingsStore;
  } = {},
) {
  const onLoggedOut = vi.fn();
  const onEnterModeChange = vi.fn();
  render(
    <Settings
      account={account}
      onClose={() => {}}
      onLoggedOut={onLoggedOut}
      enterMode="submit"
      onEnterModeChange={onEnterModeChange}
      autostart={options.autostart}
      onOpenPasskeyInBrowser={options.onOpenPasskeyInBrowser}
      server={options.server}
      desktopSettings={options.desktopSettings}
    />,
  );
  return { account, onLoggedOut, onEnterModeChange };
}

describe("設定の画面：上限と既定の寿命（T-73）", () => {
  it("AC-12-1 いまの値（初期値はテキスト 1MB、画像 15MB、1 日）を出し、変えて保存できる", async () => {
    const { account } = show();
    const text = (await screen.findByLabelText("テキストの上限（KB）")) as HTMLInputElement;
    const image = screen.getByLabelText("画像の上限（MB）") as HTMLInputElement;
    const lifetime = screen.getByLabelText("既定の寿命") as HTMLSelectElement;
    expect([text.value, image.value, lifetime.value]).toEqual(["1024", "15", "24h"]);

    fireEvent.input(text, { target: { value: "2048" } });
    fireEvent.input(image, { target: { value: "30" } });
    fireEvent.change(lifetime, { target: { value: "1h" } });
    fireEvent.click(screen.getByRole("button", { name: "設定を保存" }));

    await waitFor(() =>
      expect(account.putSettings).toHaveBeenCalledWith({
        textLimitBytes: 2048 * 1024,
        imageLimitBytes: 30 * MIB,
        defaultLifetime: "1h",
      }),
    );
    expect(await screen.findByText("保存しました")).toBeTruthy();
  });

  it("AC-12-4 範囲の外の値は送らず、設定できる範囲を出す", async () => {
    const { account } = show();
    fireEvent.input(await screen.findByLabelText("画像の上限（MB）"), { target: { value: "91" } });
    fireEvent.click(screen.getByRole("button", { name: "設定を保存" }));
    expect(await screen.findByText("画像の上限は 1 MB〜90 MB の整数で入れてください")).toBeTruthy();
    expect(account.putSettings).not.toHaveBeenCalled();
  });
});

describe("設定の画面：ログイン中の端末（T-73）", () => {
  it("AC-13-1 端末の名前、ログインした時刻、最後に使った時刻を出し、いま使っている端末に印を付ける", async () => {
    show();
    const list = await screen.findByRole("list", { name: "ログイン中の端末" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Mac の Chrome");
    expect(rows[0]?.textContent).toContain("この端末");
    expect(rows[0]?.textContent).toContain(formatDateTime(NOW - 86_400_000));
    expect(rows[0]?.textContent).toContain(formatDateTime(NOW - 60_000));
    expect(rows[1]?.textContent).not.toContain("この端末");
  });

  it("確かめ直しが要るときは、パスキーの確認を出してから端末を無効にする", async () => {
    const account = fakeAccount();
    account.revokeSession = reauthFirst(undefined);
    show(account);
    const list = await screen.findByRole("list", { name: "ログイン中の端末" });
    fireEvent.click(within(list).getByRole("button", { name: "Android の Chrome を無効にする" }));
    await waitFor(() => expect(account.revokeSession).toHaveBeenCalledTimes(2));
    expect(account.reauth).toHaveBeenCalledTimes(1);
    expect(vi.mocked(account.reauth).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(account.revokeSession).mock.invocationCallOrder[1] ?? 0,
    );
  });

  it("パスキーの確認を取り消したら、操作をやめて理由を出す", async () => {
    const account = fakeAccount({
      reauth: vi.fn(async () => ({ ok: false as const, message: "取り消されました" })),
    });
    account.revokeSession = reauthFirst(undefined);
    show(account);
    const list = await screen.findByRole("list", { name: "ログイン中の端末" });
    fireEvent.click(within(list).getByRole("button", { name: "Android の Chrome を無効にする" }));
    expect(await screen.findByText("取り消されました")).toBeTruthy();
    expect(account.revokeSession).toHaveBeenCalledTimes(1);
  });
});

describe("設定の画面：パスキーと回復コード（T-73）", () => {
  it("パスキーを並べ、足したり消したりできる", async () => {
    const { account } = show();
    const list = await screen.findByRole("list", { name: "パスキー" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "パスキーを足す" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));

    fireEvent.click(within(list).getByRole("button", { name: "iPhone の Safari を消す" }));
    await waitFor(() => expect(account.deletePasskey).toHaveBeenCalledWith("pk2"));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
  });

  it("最後の 1 つのパスキーを消そうとしたら、サーバーの理由を出す", async () => {
    const account = fakeAccount({
      deletePasskey: vi.fn(async () => ({
        ok: false as const,
        problem: { status: 409, title: "最後の 1 つのパスキーは消せません" },
      })),
    });
    show(account);
    const list = await screen.findByRole("list", { name: "パスキー" });
    fireEvent.click(within(list).getByRole("button", { name: "Mac の Chrome を消す" }));
    expect(await screen.findByText("最後の 1 つのパスキーは消せません")).toBeTruthy();
  });

  it("回復コードを作り直すと、新しい 10 個を 1 回だけ出す", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "回復コードを作り直す" }));
    const codes = await screen.findByRole("list", { name: "回復コード" });
    expect(within(codes).getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "書き留めました" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "回復コード" })).toBeNull());
  });

  it("ログアウトすると、ログイン画面に戻す", async () => {
    const { account, onLoggedOut } = show();
    fireEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalled());
    expect(account.logout).toHaveBeenCalled();
  });
});

describe("設定の画面：この端末（T-76）", () => {
  it("AC-12-6 Enter の動きを選べ、選んだらすぐに変わる。サーバーには送らない", async () => {
    const { account, onEnterModeChange } = show();
    const select = (await screen.findByLabelText("Enter キー")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Enter で追加、Shift+Enter で改行",
      "Enter で改行、Ctrl+Enter（Cmd+Enter）で追加",
    ]);
    expect(select.value).toBe("submit");

    fireEvent.change(select, { target: { value: "newline" } });
    expect(onEnterModeChange).toHaveBeenCalledWith("newline");
    expect(account.putSettings).not.toHaveBeenCalled();
  });

  it("AC-14-12 デスクトップでは、自動起動を設定の画面で切れる", async () => {
    const autostart: Autostart = {
      isEnabled: vi.fn(async () => true),
      setEnabled: vi.fn(async () => {}),
    };
    show(fakeAccount(), { autostart });

    const toggle = (await screen.findByLabelText(
      "PC にログインしたときに自動で起動する",
    )) as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    fireEvent.click(toggle);
    await waitFor(() => expect(autostart.setEnabled).toHaveBeenCalledWith(false));
    expect(toggle.checked).toBe(false);
  });

  it("AC-14-4 デスクトップでは、パスキーの追加と削除を出さず、ブラウザで設定を開くボタンを出す", async () => {
    const onOpenPasskeyInBrowser = vi.fn();
    show(fakeAccount(), { onOpenPasskeyInBrowser });

    // 一覧は出るが、窓の中では追加も削除もできない
    await screen.findByLabelText("パスキー");
    expect(screen.queryByRole("button", { name: "パスキーを足す" })).toBeNull();
    expect(screen.queryByRole("button", { name: /を消す/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "ブラウザで設定を開く" }));
    expect(onOpenPasskeyInBrowser).toHaveBeenCalledTimes(1);
  });

  it("ブラウザでは、自動起動の設定を出さない", () => {
    show();
    expect(screen.queryByLabelText("PC にログインしたときに自動で起動する")).toBeNull();
  });
});

describe("設定の画面：つなぐサーバー（T-103）", () => {
  it("AC-15-12 デスクトップでは、つないでいるサーバーを出し、変えるボタンを押せる", async () => {
    const onChange = vi.fn();
    show(fakeAccount(), { server: { address: "https://kakitome.me.workers.dev", onChange } });
    expect(await screen.findByText("https://kakitome.me.workers.dev")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "つなぐサーバーを変える" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("AC-15-11 設定の画面から、スマホ用の QR コードをいつでも出せる", async () => {
    show(fakeAccount(), {
      server: {
        address: "https://kakitome.me.workers.dev",
        onChange: () => {},
        qr: () => <p>QR コードの部品</p>,
      },
    });
    expect(screen.queryByText("QR コードの部品")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "スマホで使う" }));
    expect(screen.getByText("QR コードの部品")).toBeTruthy();
  });

  it("ブラウザでは、つなぐサーバーの欄を出さない", async () => {
    show();
    await screen.findByRole("heading", { name: "設定" });
    expect(screen.queryByRole("button", { name: "つなぐサーバーを変える" })).toBeNull();
  });
});

/** Rust の端末の設定の偽物。`fail` を渡すと、保存をその文言で断る。 */
function fakeDesktopSettings(fail?: string) {
  let current: DesktopSettings = {
    sendSlot: 0,
    toggleShortcut: "CommandOrControl+Shift+K",
    sendShortcut: "CommandOrControl+Shift+J",
  };
  const store = {
    isMac: true,
    load: vi.fn(async () => current),
    save: vi.fn(async (next: DesktopSettings) => {
      if (fail) throw fail;
      current = next;
      return next;
    }),
  } satisfies DesktopSettingsStore;
  return store;
}

describe("設定の画面：送る先とショートカットキー（T-110）", () => {
  it("AC-14-16 送る先のスロットを選ぶと、端末の設定に保存し、サーバーには送らない", async () => {
    const desktopSettings = fakeDesktopSettings();
    const { account } = show(fakeAccount(), { desktopSettings });

    const select = (await screen.findByLabelText("クリップボードを送る先")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("0"));
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "スロット 1",
      "スロット 2",
      "スロット 3",
      "スロット 4",
      "スロット 5",
      "スロット 6",
      "スロット 7",
    ]);

    fireEvent.change(select, { target: { value: "4" } });
    await waitFor(() =>
      expect(desktopSettings.save).toHaveBeenCalledWith({
        sendSlot: 4,
        toggleShortcut: "CommandOrControl+Shift+K",
        sendShortcut: "CommandOrControl+Shift+J",
      }),
    );
    expect(account.putSettings).not.toHaveBeenCalled();
  });

  it("AC-14-19 キーの欄で押したキーに変えられる。mac では Cmd で表示する", async () => {
    const desktopSettings = fakeDesktopSettings();
    show(fakeAccount(), { desktopSettings });

    const toggle = (await screen.findByLabelText("窓を開け閉めするキー")) as HTMLInputElement;
    await waitFor(() => expect(toggle.value).toBe("Cmd+Shift+K"));
    const send = screen.getByLabelText("クリップボードを送るキー") as HTMLInputElement;
    expect(send.value).toBe("Cmd+Shift+J");

    fireEvent.keyDown(toggle, { code: "KeyM", metaKey: true, altKey: true });
    await waitFor(() =>
      expect(desktopSettings.save).toHaveBeenCalledWith(
        expect.objectContaining({ toggleShortcut: "CommandOrControl+Alt+M" }),
      ),
    );
    await waitFor(() => expect(toggle.value).toBe("Cmd+Option+M"));
  });

  it("AC-14-19 2 つに同じキーは選べない", async () => {
    const desktopSettings = fakeDesktopSettings();
    show(fakeAccount(), { desktopSettings });

    const send = (await screen.findByLabelText("クリップボードを送るキー")) as HTMLInputElement;
    await waitFor(() => expect(send.value).toBe("Cmd+Shift+J"));
    fireEvent.keyDown(send, { code: "KeyK", metaKey: true, shiftKey: true });

    expect(
      await screen.findByText("2 つのショートカットキーに、同じキーは選べません"),
    ).toBeTruthy();
    expect(desktopSettings.save).not.toHaveBeenCalled();
    expect(send.value).toBe("Cmd+Shift+J");
  });

  it("AC-14-19 登録できないキーなら、その旨を出して前のキーのままにする", async () => {
    const reason =
      "クリップボードを送るキーを登録できませんでした。ほかのアプリが使っているかもしれません。前のキーのままにします";
    const desktopSettings = fakeDesktopSettings(reason);
    show(fakeAccount(), { desktopSettings });

    const send = (await screen.findByLabelText("クリップボードを送るキー")) as HTMLInputElement;
    await waitFor(() => expect(send.value).toBe("Cmd+Shift+J"));
    fireEvent.keyDown(send, { code: "KeyV", metaKey: true, shiftKey: true });

    expect(await screen.findByText(reason)).toBeTruthy();
    expect(send.value).toBe("Cmd+Shift+J");
  });

  it("ブラウザでは、送る先とショートカットキーの設定を出さない", () => {
    show();
    expect(screen.queryByLabelText("クリップボードを送る先")).toBeNull();
    expect(screen.queryByLabelText("窓を開け閉めするキー")).toBeNull();
  });
});
