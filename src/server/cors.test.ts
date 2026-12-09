import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { appTokensForTest, ORIGIN, post } from "./test-helpers";

const APP_ORIGINS = ["tauri://localhost", "http://tauri.localhost"];

function send(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | null = null,
) {
  return exports.default.fetch(`${ORIGIN}${path}`, { method, headers, body });
}

function preflight(origin: string) {
  return send("OPTIONS", "/api/items", {
    origin,
    "access-control-request-method": "POST",
    "access-control-request-headers": "authorization,content-type",
  });
}

describe("アプリのオリジンの CORS（T-92）", () => {
  it("アプリのオリジンからのプリフライトに、Authorization を許す返事をする", async () => {
    for (const origin of APP_ORIGINS) {
      const res = await preflight(origin);
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-methods")).toContain("POST");
      expect(res.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
        "authorization",
      );
      expect(res.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
        "content-type",
      );
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      expect(res.headers.get("vary")?.toLowerCase()).toContain("origin");
    }
  });

  it("ほかのオリジンには CORS を返さない", async () => {
    const res = await preflight("https://evil.example");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-methods")).toBeNull();
    expect(res.headers.get("access-control-allow-headers")).toBeNull();
  });

  it("Bearer の実際の応答にも、アプリのオリジンにだけ CORS を返す", async () => {
    const { tokens } = await appTokensForTest("cors-token");
    const authorization = `Bearer ${tokens.accessToken}`;

    for (const origin of APP_ORIGINS) {
      const res = await send("GET", "/api/session", { origin, authorization });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    }

    const evil = await send("GET", "/api/session", {
      origin: "https://evil.example",
      authorization,
    });
    expect(evil.status).toBe(200);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("これまでどおり、Web のオリジンからの書き込みは Origin を確かめる", async () => {
    const { cookie } = await appTokensForTest("cors-web");
    const res = await post("/api/auth/logout", {}, { cookie, origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });
});
