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
