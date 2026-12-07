import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createAuthenticator } from "../board/test-authenticator";
import { ORIGIN, setupTokenFor } from "../board/test-helpers";
import { boardStub } from "./board";

const TOKEN = setupTokenFor("route-setup");

function post(path: string, body: unknown) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/setup（T-32）", () => {
  it("AC-8-6 AC-8-10 設定トークンで登録すると、Cookie と回復コード 10 個を返す", async () => {
    await runInDurableObject(boardStub(env), (instance) => {
      instance.setupToken = () => TOKEN;
    });
    const authenticator = await createAuthenticator();

    const optionsRes = await post("/api/auth/setup/options", { token: TOKEN });
    expect(optionsRes.status).toBe(200);
    const options = await optionsRes.json<Parameters<typeof authenticator.register>[0]>();
    const response = await authenticator.register(options, ORIGIN);

    const res = await post("/api/auth/setup/verify", { token: TOKEN, response, label: "Mac" });
    expect(res.status).toBe(200);
    const body = await res.json<{ recoveryCodes: string[] }>();
    expect(body.recoveryCodes).toHaveLength(10);
    expect(body).not.toHaveProperty("token");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-kakitome=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict/);

    const session = await exports.default.fetch(`${ORIGIN}/api/session`, {
      headers: { cookie: cookie.split(";")[0] ?? "" },
    });
    expect(session.status).toBe(200);
  });

  it("AC-8-6 間違った設定トークンには 401 を返す", async () => {
    const res = await post("/api/auth/setup/options", { token: "wrong" });
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toMatch(/^application\/problem\+json/);
  });

  it("JSON でない本文、形の違う本文には 400 を返す", async () => {
    const res = await exports.default.fetch(`${ORIGIN}/api/auth/setup/options`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: "{",
    });
    expect(res.status).toBe(400);
    expect((await post("/api/auth/setup/verify", { token: TOKEN })).status).toBe(400);
  });
});
