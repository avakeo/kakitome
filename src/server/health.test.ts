import { exports } from "cloudflare:workers";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { API_VERSION } from "../domain/version";
import { requireConfigured } from "./configured";

describe("GET /api/health", () => {
  it("GET /api/health は 200 を返す", async () => {
    const res = await exports.default.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
  });

  it("AC-15-10 kakitome であることと、API の版を返す", async () => {
    const res = await exports.default.fetch("https://example.com/api/health");
    expect(await res.json()).toEqual({ ok: true, app: "kakitome", api: API_VERSION });
  });
});

describe("RP_ID のない Worker（T-101）", () => {
  const app = new Hono<{ Bindings: { RP_ID?: string; ORIGINS?: string } }>();
  app.use("*", requireConfigured);
  app.get("*", (c) => c.text("ok"));

  it("AC-15-4 RP_ID が空なら、すべてのリクエストに 503 を返す", async () => {
    const res = await app.request("/api/health", {}, { RP_ID: "", ORIGINS: "" });
    expect(res.status).toBe(503);
    const page = await app.request("/", {}, {});
    expect(page.status).toBe(503);
  });

  it("AC-15-4 RP_ID と ORIGINS があれば通す", async () => {
    const res = await app.request(
      "/api/health",
      {},
      { RP_ID: "kakitome.me.workers.dev", ORIGINS: "https://kakitome.me.workers.dev" },
    );
    expect(res.status).toBe(200);
  });
});
