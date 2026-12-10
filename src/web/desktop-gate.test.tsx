import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { DesktopGate } from "./desktop-gate";
import { fakeSync } from "./test/fake-sync";

function show(options: { loggedIn?: boolean; login?: () => Promise<void> } = {}) {
  const checkLogin = vi.fn(async () => options.loggedIn ?? false);
  const login = vi.fn(options.login ?? (async () => {}));
  const { sync, sockets } = fakeSync();
  render(<DesktopGate checkLogin={checkLogin} login={login} app={{ sync }} />);
  return { checkLogin, login, sync, sockets };
}

describe("デスクトップのログイン画面（修正1）", () => {
  it("AC-14-7 ログインしていないときは「ブラウザでログイン」だけを出し、押すとログインを呼ぶ", async () => {
    const { login } = show();
    const button = await screen.findByRole("button", { name: "ブラウザでログイン" });
    // 窓の中ではパスキーを使えないので、パスキーのボタンは出さない
    expect(screen.queryByRole("button", { name: "パスキーでログイン" })).toBeNull();

    fireEvent.click(button);
    await waitFor(() => expect(login).toHaveBeenCalledTimes(1));
    // 成功したら、メモの画面に移る
    expect(await screen.findByRole("heading", { name: "kakitome" })).toBeTruthy();
  });

  it("AC-14-7 ログインを待っている間は「ブラウザでログインを続けてください」と出し、押し直せるようにしておく", async () => {
    const { login } = show({ login: () => new Promise<void>(() => {}) });
    fireEvent.click(await screen.findByRole("button", { name: "ブラウザでログイン" }));
    expect(await screen.findByText(/ブラウザでログインを続けてください/)).toBeTruthy();
    // ブラウザを閉じてしまっても、アプリを終了せずにやり直せる
    const button = screen.getByRole("button", { name: "ブラウザでログイン" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(login).toHaveBeenCalledTimes(2));
  });

  it("AC-14-7 押し直したら、前のログインの結果（止めたときのエラー）は出さず、新しいログインの結果で画面を変える", async () => {
    const pending: { resolve: () => void; reject: (cause: unknown) => void }[] = [];
    show({
      login: () =>
        new Promise<void>((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "ブラウザでログイン" }));
    fireEvent.click(screen.getByRole("button", { name: "ブラウザでログイン" }));
    await waitFor(() => expect(pending).toHaveLength(2));

    pending[0]?.reject("新しいログインに切り替えました");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/ブラウザでログインを続けてください/)).toBeTruthy();

    pending[1]?.resolve();
    expect(await screen.findByRole("heading", { name: "kakitome" })).toBeTruthy();
  });

  it("AC-14-7 ログインに失敗したら理由を出して、ボタンに戻る", async () => {
    show({
      login: async () => {
        throw "ブラウザからの戻りが時間切れになりました";
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "ブラウザでログイン" }));
    expect(await screen.findByText("ブラウザからの戻りが時間切れになりました")).toBeTruthy();
    const button = screen.getByRole("button", { name: "ブラウザでログイン" }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("AC-14-7 ログイン中に 401 になったら、ログイン画面に戻る", async () => {
    const { sync } = show({ loggedIn: true });
    expect(await screen.findByRole("heading", { name: "kakitome" })).toBeTruthy();

    sync.onUnauthorized();
    expect(await screen.findByRole("button", { name: "ブラウザでログイン" })).toBeTruthy();
  });
});
