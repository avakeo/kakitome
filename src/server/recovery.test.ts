import { describe, expect, it } from "vitest";
import { cookieOf, get, post, registerFirstPasskey } from "./test-helpers";

describe("回復コードの API（T-34）", () => {
  it("AC-8-11 POST /api/auth/recovery で回復コードを使ってログインできる。同じ回復コードは 401", async () => {
    const { recoveryCodes } = await registerFirstPasskey("recovery-route-token");
    const code = recoveryCodes[0];

    const res = await post("/api/auth/recovery", { code, label: "iPad" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await get("/api/session", { cookie: cookieOf(res) })).status).toBe(200);

    expect((await post("/api/auth/recovery", { code, label: "iPad" })).status).toBe(401);
  });

  it("AC-8-13 POST /api/recovery-codes は、確かめ直したばかりのセッションなら新しい回復コードを返す", async () => {
    const { cookie } = await registerFirstPasskey("recovery-regenerate-token");
    const res = await post("/api/recovery-codes", {}, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json<{ recoveryCodes: string[] }>()).recoveryCodes).toHaveLength(10);
  });

  it("AC-8-13 POST /api/recovery-codes は、ログインしていなければ 401", async () => {
    expect((await post("/api/recovery-codes", {})).status).toBe(401);
  });
});
