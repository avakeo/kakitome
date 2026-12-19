import { afterEach, describe, expect, it, vi } from "vitest";
import { browserAccount } from "./account";

afterEach(() => vi.unstubAllGlobals());

describe("設定の画面から呼ぶ API（ブラウザ）", () => {
  it("AC-16-8 鍵を作ると、201 の本文から鍵を受け取る", async () => {
    const key = { id: "k1", label: "iPhone", slot: 1, createdAt: 1, lastUsedAt: null };
    const fetch = vi.fn(async (_path: string, _init: RequestInit) =>
      Response.json({ token: "t", key }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetch);

    expect(await browserAccount.createSendKey({ label: "iPhone", slot: 1 })).toEqual({
      ok: true,
      value: { token: "t", key },
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/send-keys",
      expect.objectContaining({ method: "POST", body: '{"label":"iPhone","slot":1}' }),
    );
  });

  it("本文のない 204 も成功として扱う", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    expect(await browserAccount.revokeSendKey("k1")).toEqual({ ok: true, value: undefined });
  });
});
