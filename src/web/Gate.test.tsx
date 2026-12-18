import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Gate } from "./Gate";
import { fakeApi } from "./test/fake-api";
import { fakeAuth } from "./test/fake-auth";
import { fakeSync } from "./test/fake-sync";
import { textItem } from "./test/items";

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

describe("ログインの画面（T-72）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  function show(auth = fakeAuth()) {
    const { sync, sockets } = fakeSync({ seq: 1, items: [textItem({ body: "ひみつのメモ" })] });
    render(<Gate auth={auth} app={{ sync, api: fakeApi() }} />);
    return { auth, sockets };
  }

  /** メモの画面が出たか。 */
  const appShown = () => screen.findByRole("textbox", { name: "書き留める" });

  it("AC-8-1 ログインしていないときは、ログイン画面だけを出し、項目は 1 つも出さない", async () => {
    const { sockets } = show();
    expect(await screen.findByRole("button", { name: "パスキーでログイン" })).toBeTruthy();
    expect(screen.queryByText("ひみつのメモ")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "書き留める" })).toBeNull();
    expect(sockets).toHaveLength(0);
  });

  it("ログインしていれば、そのままメモの画面を出す", async () => {
    show(fakeAuth({ session: vi.fn(async () => "in" as const) }));
    expect(await appShown()).toBeTruthy();
  });

  it("パスキーでログインできたら、メモの画面を出す", async () => {
    const { auth } = show();
    fireEvent.click(await screen.findByRole("button", { name: "パスキーでログイン" }));
    expect(await appShown()).toBeTruthy();
    expect(auth.login).toHaveBeenCalledTimes(1);
  });

  it("ログインに失敗したら、理由を出してログイン画面のままにする", async () => {
    show(
      fakeAuth({
        login: vi.fn(async () => ({
          ok: false as const,
          message: "パスキーを確かめられませんでした",
        })),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "パスキーでログイン" }));
    expect(await screen.findByText("パスキーを確かめられませんでした")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "書き留める" })).toBeNull();
  });

  it("回復コードでログインできる", async () => {
    const { auth } = show();
    fireEvent.click(await screen.findByRole("button", { name: "回復コードで入る" }));
    fireEvent.input(screen.getByRole("textbox", { name: "回復コード" }), {
      target: { value: "ABCD-EFGH-JKMN" },
    });
    fireEvent.click(screen.getByRole("button", { name: "入る" }));
    expect(await appShown()).toBeTruthy();
    expect(auth.recover).toHaveBeenCalledWith("ABCD-EFGH-JKMN");
  });

  it("AC-8-10 最初のパスキーを登録したら回復コードを 10 個出し、閉じたら二度と出さない", async () => {
    const { auth } = show();
    fireEvent.click(await screen.findByRole("button", { name: "最初の登録" }));
    fireEvent.input(screen.getByLabelText("設定トークン"), { target: { value: "x".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "パスキーを登録" }));

    const list = await screen.findByRole("list", { name: "回復コード" });
    expect(list.querySelectorAll("li")).toHaveLength(10);
    expect(auth.setup).toHaveBeenCalledWith("x".repeat(32));

    fireEvent.click(screen.getByRole("button", { name: "書き留めました" }));
    expect(await appShown()).toBeTruthy();
    expect(screen.queryByText("CODE-0000-AAAA")).toBeNull();
  });

  it("AC-15-6 アプリから設定トークンを渡されたら、最初の登録の画面に入れておき、入れずに登録できる", async () => {
    const { sync } = fakeSync();
    const auth = fakeAuth();
    render(<Gate auth={auth} app={{ sync, api: fakeApi() }} setupToken={"t".repeat(43)} />);
    fireEvent.click(await screen.findByRole("button", { name: "パスキーを登録" }));
    expect(await screen.findByRole("list", { name: "回復コード" })).toBeTruthy();
    expect(auth.setup).toHaveBeenCalledWith("t".repeat(43));
  });

  it("使っている途中でログインが切れたら、ログイン画面に戻す", async () => {
    const { sync } = fakeSync();
    const auth = fakeAuth({ session: vi.fn(async () => "in" as const) });
    render(<Gate auth={auth} app={{ sync, api: fakeApi() }} />);
    await appShown();
    sync.onUnauthorized();
    expect(await screen.findByRole("button", { name: "パスキーでログイン" })).toBeTruthy();
  });

  it("サーバーにつながらないときは、その旨と「もう一度」を出す", async () => {
    const session = vi
      .fn<() => Promise<"in" | "out" | "error">>()
      .mockResolvedValueOnce("error")
      .mockResolvedValue("out");
    show(fakeAuth({ session }));
    fireEvent.click(await screen.findByRole("button", { name: "もう一度" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "パスキーでログイン" })).toBeTruthy(),
    );
  });
});
