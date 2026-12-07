import { describe, expect, it } from "vitest";
import { cookieOf, get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

describe("POST /api/auth/login（T-33）", () => {
  it("AC-8-5 パスキーでログインすると Cookie を渡し、その Cookie で API を使える", async () => {
    const { authenticator } = await registerFirstPasskey();
    const options = await (await post("/api/auth/login/options", {})).json();
    const response = await authenticator.authenticate(
      options as Parameters<typeof authenticator.authenticate>[0],
      ORIGIN,
    );

    const res = await post("/api/auth/login/verify", { response, label: "iPhone" });
    expect(res.status).toBe(200);
    expect((await get("/api/session", { cookie: cookieOf(res) })).status).toBe(200);
  });

  it("AC-8-12 5 回続けて失敗したら 429 を返し、Retry-After を付ける", async () => {
    const { authenticator } = await registerFirstPasskey("server-lock-token");
    const attempt = async (origin: string) => {
      const options = await (await post("/api/auth/login/options", {})).json();
      const response = await authenticator.authenticate(
        options as Parameters<typeof authenticator.authenticate>[0],
        origin,
      );
      return post("/api/auth/login/verify", { response, label: "x" });
    };

    for (let i = 0; i < 5; i++) {
      expect((await attempt("https://evil.example")).status).toBe(401);
    }
    const locked = await attempt(ORIGIN);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});
