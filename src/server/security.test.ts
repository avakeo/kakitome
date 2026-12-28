import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "../domain/security-headers";
import { get, ORIGIN, registerFirstPasskey } from "./test-helpers";

function send(method: string, path: string, headers: Record<string, string>, body?: string) {
  return exports.default.fetch(`${ORIGIN}${path}`, { method, headers, body: body ?? null });
}

describe("Origin の確認（T-37）", () => {
  it("AC-8-2 別のオリジンからの POST は 403", async () => {
    const { cookie } = await registerFirstPasskey("origin-token");
    const json = { cookie, "content-type": "application/json" };

    const evil = await send(
      "POST",
      "/api/auth/logout",
      { ...json, origin: "https://evil.example" },
      "{}",
    );
    expect(evil.status).toBe(403);
    expect(evil.headers.get("content-type")).toMatch(/^application\/problem\+json/);

    const none = await send("POST", "/api/auth/logout", json, "{}");
    expect(none.status).toBe(403);

    expect((await get("/api/session", { cookie })).status).toBe(200);
  });

  it("AC-8-2 別のオリジンからの DELETE も 403", async () => {
    const { cookie } = await registerFirstPasskey("origin-delete-token");
    const res = await send("DELETE", "/api/sessions/x", { cookie, origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("同じオリジンからの POST は通す", async () => {
    const { cookie } = await registerFirstPasskey("origin-ok-token");
    const res = await send(
      "POST",
      "/api/auth/logout",
      { cookie, origin: ORIGIN, "content-type": "application/json" },
      "{}",
    );
    expect(res.status).toBe(204);
  });

  it("JSON でもマルチパートでもない本文の POST は 415", async () => {
    const res = await send(
      "POST",
      "/api/auth/login/options",
      { origin: ORIGIN, "content-type": "text/plain" },
      "{}",
    );
    expect(res.status).toBe(415);
  });
});

describe("セキュリティのヘッダー（T-37）", () => {
  it("応答に CSP と HSTS が付く", async () => {
    for (const res of [await get("/api/health"), await get("/api/session")]) {
      expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("strict-transport-security")).toMatch(/max-age=\d+/);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(res.headers.get(name), name).toBe(value);
      }
    }
  });
});
