import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { ServerChoice } from "./ServerChoice";

function show(connect = vi.fn(async (address: string) => address)) {
  const onPublish = vi.fn();
  const onConnected = vi.fn();
  render(<ServerChoice connect={connect} onPublish={onPublish} onConnected={onConnected} />);
  return { connect, onPublish, onConnected };
}

describe("つなぐサーバーを決める画面（T-103）", () => {
  it("AC-15-1 「Cloudflare に公開する」と「公開済みのサーバーにつなぐ」の 2 つだけを出す", () => {
    const { onPublish } = show();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Cloudflare に公開する",
      "公開済みのサーバーにつなぐ",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Cloudflare に公開する" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("AC-15-10 アドレスを入れてつなぐと、確かめたアドレスで次に進む", async () => {
    const { connect, onConnected } = show(vi.fn(async () => "https://kakitome.me.workers.dev"));
    fireEvent.click(screen.getByRole("button", { name: "公開済みのサーバーにつなぐ" }));
    fireEvent.input(screen.getByLabelText("サーバーのアドレス"), {
      target: { value: " https://kakitome.me.workers.dev/ " },
    });
    fireEvent.click(screen.getByRole("button", { name: "つなぐ" }));
    await waitFor(() =>
      expect(onConnected).toHaveBeenCalledWith("https://kakitome.me.workers.dev"),
    );
    expect(connect).toHaveBeenCalledWith("https://kakitome.me.workers.dev/");
  });

  it("AC-15-10 断られたら理由を出し、次に進まない", async () => {
    const { onConnected } = show(
      vi.fn(async () => {
        throw new Error("このアドレスは kakitome のサーバーではありません");
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "公開済みのサーバーにつなぐ" }));
    fireEvent.input(screen.getByLabelText("サーバーのアドレス"), {
      target: { value: "https://other.me.workers.dev" },
    });
    fireEvent.click(screen.getByRole("button", { name: "つなぐ" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "このアドレスは kakitome のサーバーではありません",
    );
    expect(onConnected).not.toHaveBeenCalled();
  });
});
