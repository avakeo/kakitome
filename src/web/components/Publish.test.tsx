import { act, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { Publish, type PublishBridge, type SetupAccount, type SetupStage } from "./Publish";

function fakeBridge() {
  let stageListener: ((stage: SetupStage) => void) | null = null;
  let accountsListener: ((accounts: SetupAccount[]) => void) | null = null;
  let finish: { resolve: (address: string) => void; reject: (cause: unknown) => void } | null =
    null;
  const bridge: PublishBridge = {
    publish: vi.fn(
      () =>
        new Promise<string>((resolve, reject) => {
          finish = { resolve, reject };
        }),
    ),
    onStage: (listener) => {
      stageListener = listener;
      return () => {
        stageListener = null;
      };
    },
    onAccounts: (listener) => {
      accountsListener = listener;
      return () => {
        accountsListener = null;
      };
    },
    chooseAccount: vi.fn(async () => {}),
  };
  return {
    bridge,
    stage: (stage: SetupStage) => act(() => stageListener?.(stage)),
    accounts: (accounts: SetupAccount[]) => act(() => accountsListener?.(accounts)),
    resolve: (address: string) => act(() => finish?.resolve(address)),
    reject: (message: string) => act(() => finish?.reject(new Error(message))),
  };
}

function show() {
  const fake = fakeBridge();
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(<Publish bridge={fake.bridge} onDone={onDone} onCancel={onCancel} />);
  return { ...fake, onDone, onCancel };
}

describe("公開の画面（T-105）", () => {
  it("AC-15-2 押すと公開を始め、いまの段階を出す", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    expect(fake.bridge.publish).toHaveBeenCalledTimes(1);
    await fake.stage("login");
    expect(screen.getByText(/ブラウザで Cloudflare にログインし、許可してください/)).toBeTruthy();
    await fake.stage("bucket");
    const current = screen.getByText("画像の置き場所（R2）を作る");
    expect(current.closest("li")?.getAttribute("aria-current")).toBe("step");
    // 前の段階は終わった印が付く
    expect(screen.getByText("Cloudflare にログイン").closest("li")?.className).toContain("done");
  });

  it("AC-15-2 終わったら、公開したアドレスを出して次に進める", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    await fake.resolve("https://kakitome.me.workers.dev");
    expect(await screen.findByText("https://kakitome.me.workers.dev")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "使い始める" }));
    expect(fake.onDone).toHaveBeenCalledWith("https://kakitome.me.workers.dev");
  });

  it("AC-15-11 終わった画面に、スマホ用の QR コードを出す", async () => {
    const fake = fakeBridge();
    render(
      <Publish
        bridge={fake.bridge}
        onDone={() => {}}
        onCancel={() => {}}
        doneExtra={(address) => <p>{`QR: ${address}`}</p>}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    await fake.resolve("https://kakitome.me.workers.dev");
    expect(await screen.findByText("QR: https://kakitome.me.workers.dev")).toBeTruthy();
  });

  it("AC-15-3 アカウントが複数なら選ばせ、選んだ ID を返す", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    await fake.accounts([
      { id: "a", name: "仕事" },
      { id: "b", name: "自分" },
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "自分" }));
    fireEvent.click(screen.getByRole("button", { name: "このアカウントに公開する" }));
    await waitFor(() => expect(fake.bridge.chooseAccount).toHaveBeenCalledWith("b"));
    expect(screen.queryByRole("radio", { name: "自分" })).toBeNull();
  });

  it("AC-15-3 選ぶのをやめたら null を返す", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    await fake.accounts([
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    await waitFor(() => expect(fake.bridge.chooseAccount).toHaveBeenCalledWith(null));
  });

  it("AC-15-8 止まったら理由を出し、「続ける」でやり直せる", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして公開する" }));
    await fake.reject("R2 が有効になっていません。Cloudflare のダッシュボードで…");
    expect((await screen.findByRole("alert")).textContent).toContain("R2 が有効になっていません");
    fireEvent.click(screen.getByRole("button", { name: "続ける" }));
    expect(fake.bridge.publish).toHaveBeenCalledTimes(2);
  });

  it("T-108 更新では、更新の言葉を出し、最初の登録の案内は出さない", async () => {
    const fake = fakeBridge();
    const onDone = vi.fn();
    render(<Publish mode="update" bridge={fake.bridge} onDone={onDone} onCancel={() => {}} />);
    expect(screen.getByRole("heading", { name: "サーバーを更新する" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare にログインして更新する" }));
    await fake.resolve("https://kakitome.me.workers.dev");
    expect(await screen.findByRole("heading", { name: "更新しました" })).toBeTruthy();
    expect(screen.queryByText(/最初の登録/)).toBeNull();
    expect(screen.queryByText("最初の登録を開く")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "メモに戻る" }));
    expect(onDone).toHaveBeenCalledWith("https://kakitome.me.workers.dev");
  });

  it("始める前と止まったあとは、戻れる", async () => {
    const fake = show();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(fake.onCancel).toHaveBeenCalledTimes(1);
  });
});
