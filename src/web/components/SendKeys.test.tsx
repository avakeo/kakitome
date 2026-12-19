import { fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { formatDateTime } from "../format";
import { fakeAccount, reauthFirst } from "../test/fake-account";
import { NOW } from "../test/items";
import { Settings } from "./Settings";

const TOKEN = "k".repeat(43);

function show(account = fakeAccount(), copyText = vi.fn(async (_text: string) => {})) {
  render(
    <Settings
      account={account}
      onClose={() => {}}
      onLoggedOut={() => {}}
      enterMode="submit"
      onEnterModeChange={() => {}}
      copyText={copyText}
    />,
  );
  return { account, copyText };
}

const findList = () => screen.findByRole("list", { name: "送信用の鍵" });

async function create(label = "iPad", slot = "4") {
  fireEvent.input(await screen.findByLabelText("鍵の名前"), { target: { value: label } });
  fireEvent.change(screen.getByLabelText("鍵の送る先"), { target: { value: slot } });
  fireEvent.click(screen.getByRole("button", { name: "鍵を作る" }));
}

describe("設定の画面：送信用の鍵（T-117）", () => {
  it("AC-16-11 鍵の名前、送る先のスロット、作った時刻、最後に使った時刻が並ぶ", async () => {
    show();
    const rows = within(await findList()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("iPhone");
    expect(rows[0]?.textContent).toContain("スロット 2");
    expect(rows[0]?.textContent).toContain(formatDateTime(NOW - 86_400_000));
    expect(rows[0]?.textContent).toContain(`最後に使った ${formatDateTime(NOW - 60_000)}`);
    expect(rows[1]?.textContent).toContain("まだ使っていない");
  });

  it("AC-16-8 名前と送る先を決めて作ると、鍵を 1 回だけ表示する。閉じたら二度と出ない", async () => {
    const { account } = show();
    await create();

    expect(await screen.findByText(TOKEN)).toBeTruthy();
    expect(account.createSendKey).toHaveBeenCalledWith({ label: "iPad", slot: 4 });
    expect(within(await findList()).getAllByRole("listitem")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "鍵を保存しました" }));
    expect(screen.queryByText(TOKEN)).toBeNull();
    expect((screen.getByLabelText("鍵の名前") as HTMLInputElement).value).toBe("");
  });

  it("AC-16-8 表示した鍵をコピーできる。コピーできなければ、その旨を出す", async () => {
    const copyText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    show(fakeAccount(), copyText);
    await create();

    const button = await screen.findByRole("button", { name: "鍵をコピー" });
    fireEvent.click(button);
    expect(await screen.findByText("コピーしました")).toBeTruthy();
    expect(copyText).toHaveBeenCalledWith(TOKEN);

    fireEvent.click(button);
    expect(
      await screen.findByText("コピーできませんでした。鍵を選んでコピーしてください"),
    ).toBeTruthy();
  });

  it("AC-16-8 確かめ直しが要るときは、パスキーの確認を出してから鍵を作る", async () => {
    const account = fakeAccount();
    const key = { id: "k9", label: "iPad", slot: 4, createdAt: NOW, lastUsedAt: null };
    account.createSendKey = reauthFirst({ token: TOKEN, key });
    show(account);
    await create();

    expect(await screen.findByText(TOKEN)).toBeTruthy();
    expect(account.reauth).toHaveBeenCalledTimes(1);
    expect(account.createSendKey).toHaveBeenCalledTimes(2);
  });

  it("AC-16-8 名前が空のときは、鍵を作るボタンを押せない", async () => {
    show();
    const button = (await screen.findByRole("button", { name: "鍵を作る" })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.input(screen.getByLabelText("鍵の名前"), { target: { value: "  " } });
    expect(button.disabled).toBe(true);
    fireEvent.input(screen.getByLabelText("鍵の名前"), { target: { value: "iPad" } });
    expect(button.disabled).toBe(false);
  });

  it("AC-16-12 5 個を超えて作ろうとしたら、サーバーの理由を出し、鍵は表示しない", async () => {
    show(
      fakeAccount({
        createSendKey: vi.fn(async () => ({
          ok: false as const,
          problem: { status: 409, title: "送信用の鍵は 5 個まで作れます" },
        })),
      }),
    );
    await create();
    expect(await screen.findByText("送信用の鍵は 5 個まで作れます")).toBeTruthy();
    expect(screen.queryByText(TOKEN)).toBeNull();
  });

  it("AC-16-11 鍵を無効にすると、一覧から消える。パスキーの確認は出さない", async () => {
    const { account } = show();
    const list = await findList();
    fireEvent.click(await within(list).findByRole("button", { name: "iPhone の鍵を無効にする" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    expect(account.revokeSendKey).toHaveBeenCalledWith("k1");
    expect(account.reauth).not.toHaveBeenCalled();
  });
});
