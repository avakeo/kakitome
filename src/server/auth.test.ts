import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { boardStub } from "./board";

const ORIGIN = "https://example.com";

async function login() {
  const { token } = await boardStub(env).createSession("test");
  return `__Host-kakitome=${token}`;
}

describe("ログインしていないときは 401（T-30）", () => {
  it("AC-8-2 ログインしていない状態で API にアクセスしたとき、401 を返し、項目を返さない", async () => {
    for (const path of ["/api/changes?since=0", "/api/settings", "/api/items/x/consume"]) {
      const res = await exports.default.fetch(`${ORIGIN}${path}`);
      expect(res.status, path).toBe(401);
      expect(res.headers.get("content-type")).toMatch(/^application\/problem\+json/);
      const body = await res.json<{ status: number }>();
      expect(body.status).toBe(401);
    }
  });

  it("AC-8-2 知らないトークンの Cookie では 401 を返す", async () => {
    const res = await exports.default.fetch(`${ORIGIN}/api/settings`, {
      headers: { cookie: `__Host-kakitome=${"A".repeat(43)}` },
    });
    expect(res.status).toBe(401);
  });

  it("AC-8-2 ログインした Cookie なら 401 にはしない", async () => {
    const res = await exports.default.fetch(`${ORIGIN}/api/session`, {
      headers: { cookie: await login() },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ label: "test" });
  });

  it("ヘルスチェックとログインの入り口は、ログインしなくても 401 にしない", async () => {
    for (const path of ["/api/health", "/api/auth/login/options"]) {
      const res = await exports.default.fetch(`${ORIGIN}${path}`);
      expect(res.status, path).not.toBe(401);
    }
  });
});
