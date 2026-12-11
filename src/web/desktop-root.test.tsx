import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { DesktopRoot, type ServerBridge } from "./desktop-root";

function bridge(address: string | null): ServerBridge {
  let current = address;
  return {
    address: vi.fn(async () => current),
    connect: vi.fn(async (raw: string) => {
      current = raw;
      return raw;
    }),
    forget: vi.fn(async () => {
      current = null;
    }),
  };
}

function show(server: ServerBridge) {
  render(
    <DesktopRoot
      server={server}
      publish={() => <p>公開の画面</p>}
      board={(address, changeServer) => (
        <div>
          <p>{`つないでいるサーバー: ${address}`}</p>
          <button type="button" onClick={changeServer}>
            つなぐサーバーを変える
          </button>
        </div>
      )}
    />,
  );
}

describe("デスクトップの入口：つなぐサーバー（T-103）", () => {
  it("AC-15-1 サーバーが決まっていなければ、つなぐサーバーを決める画面を出す", async () => {
    show(bridge(null));
    expect(await screen.findByRole("button", { name: "Cloudflare に公開する" })).toBeTruthy();
  });

  it("サーバーが決まっていれば、そのサーバーのメモの画面を出す", async () => {
    show(bridge("https://kakitome.me.workers.dev"));
    expect(
      await screen.findByText("つないでいるサーバー: https://kakitome.me.workers.dev"),
    ).toBeTruthy();
  });

  it("AC-15-1 「Cloudflare に公開する」で公開の画面に移る", async () => {
    show(bridge(null));
    fireEvent.click(await screen.findByRole("button", { name: "Cloudflare に公開する" }));
    expect(await screen.findByText("公開の画面")).toBeTruthy();
  });

  it("AC-15-12 つなぐサーバーを変えると、今のサーバーを忘れて、決める画面に戻る", async () => {
    const server = bridge("https://kakitome.me.workers.dev");
    show(server);
    fireEvent.click(await screen.findByRole("button", { name: "つなぐサーバーを変える" }));
    await waitFor(() => expect(server.forget).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "公開済みのサーバーにつなぐ" })).toBeTruthy();
  });
});

describe("デスクトップの入口：サーバーの更新（T-108）", () => {
  function showWithUpdate(first: "none" | "update" | "manual" | "app") {
    // 更新が終わると、サーバーはアプリと同じ版を返す
    let need = first;
    const server: ServerBridge = {
      ...bridge("https://kakitome.me.workers.dev"),
      updateNeed: vi.fn(async () => need),
    };
    render(
      <DesktopRoot
        server={server}
        publish={() => <p>公開の画面</p>}
        update={(done, cancel) => (
          <div>
            <p>更新の画面</p>
            <button
              type="button"
              onClick={() => {
                need = "none";
                done("https://kakitome.me.workers.dev");
              }}
            >
              更新が終わる
            </button>
            <button type="button" onClick={cancel}>
              更新をやめる
            </button>
          </div>
        )}
        board={(address) => <p>{`つないでいるサーバー: ${address}`}</p>}
      />,
    );
    return server;
  }

  it("T-108 版が同じなら、何も出さない", async () => {
    const server = showWithUpdate("none");
    await screen.findByText("つないでいるサーバー: https://kakitome.me.workers.dev");
    await waitFor(() => expect(server.updateNeed).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("T-108 アプリが公開したサーバーが古ければ「サーバーを更新する」を出し、更新の画面に移る", async () => {
    showWithUpdate("update");
    fireEvent.click(await screen.findByRole("button", { name: "サーバーを更新する" }));
    expect(await screen.findByText("更新の画面")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "更新が終わる" }));
    expect(
      await screen.findByText("つないでいるサーバー: https://kakitome.me.workers.dev"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "サーバーを更新する" })).toBeNull();
  });

  it("T-108 手で公開したサーバーが古ければ、pnpm run deploy で更新するよう出す", async () => {
    showWithUpdate("manual");
    expect((await screen.findByRole("status")).textContent).toContain("pnpm run deploy");
    expect(screen.queryByRole("button", { name: "サーバーを更新する" })).toBeNull();
  });

  it("T-108 サーバーのほうが新しければ、アプリを新しい版にするよう出す", async () => {
    showWithUpdate("app");
    expect((await screen.findByRole("status")).textContent).toContain("アプリを新しい版に");
  });
});
