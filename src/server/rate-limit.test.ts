import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { AUTH_LIMIT_PERIOD, limitAuth, limitSend, SEND_LIMIT_PERIOD } from "./rate-limit";

/** キーごとに数え、limit を超えたら断る偽の Rate Limiting。 */
function fakeLimiter(limit: number) {
  const counts = new Map<string, number>();
  return {
    limit: vi.fn(async ({ key }: { key: string }) => {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { success: next <= limit };
    }),
  };
}

function appWith(limiter: ReturnType<typeof fakeLimiter>) {
  const app = new Hono<{ Bindings: { AUTH_LIMITER: RateLimit } }>();
  app.use("/api/auth/*", limitAuth);
  app.all("*", (c) => c.text("ok"));
  const send = (path: string, ip?: string) =>
    app.request(
      path,
      { method: "POST", headers: ip ? { "cf-connecting-ip": ip } : {} },
      { AUTH_LIMITER: limiter },
    );
  return send;
}

describe("ログインの API を IP ごとに絞る（design.md 7 章）", () => {
  it("AC-8-12 同じ IP から上限を超えたら、Durable Object に届く前に 429 で断る", async () => {
    const send = appWith(fakeLimiter(2));
    expect((await send("/api/auth/login/verify", "203.0.113.1")).status).toBe(200);
    expect((await send("/api/auth/login/options", "203.0.113.1")).status).toBe(200);
    const res = await send("/api/auth/login/verify", "203.0.113.1");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(String(AUTH_LIMIT_PERIOD));
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(await res.json()).toMatchObject({ status: 429 });
  });

  it("AC-8-12 IP ごとに数える。ほかの IP は断らない", async () => {
    const limiter = fakeLimiter(1);
    const send = appWith(limiter);
    await send("/api/auth/login/verify", "203.0.113.1");
    expect((await send("/api/auth/login/verify", "203.0.113.1")).status).toBe(429);
    expect((await send("/api/auth/login/verify", "198.51.100.7")).status).toBe(200);
    expect(limiter.limit).toHaveBeenCalledWith({ key: "198.51.100.7" });
  });

  it("ログインの API のほかは絞らない", async () => {
    const limiter = fakeLimiter(0);
    const send = appWith(limiter);
    expect((await send("/api/items", "203.0.113.1")).status).toBe(200);
    expect(limiter.limit).not.toHaveBeenCalled();
  });

  it("IP がないリクエスト（ローカルの開発とテスト）は絞らない。Cloudflare を通れば必ず付く", async () => {
    const limiter = fakeLimiter(0);
    const send = appWith(limiter);
    expect((await send("/api/auth/login/verify")).status).toBe(200);
    expect(limiter.limit).not.toHaveBeenCalled();
  });
});

describe("送信用の鍵ごとに絞る（design.md 16 章）", () => {
  function sendWith(limiter: ReturnType<typeof fakeLimiter>) {
    const app = new Hono<{
      Bindings: { SEND_LIMITER: RateLimit };
      Variables: { sendKey: { id: string; slot: number } };
    }>();
    app.use("*", async (c, next) => {
      c.set("sendKey", { id: c.req.query("key") ?? "", slot: 0 });
      await next();
    });
    app.post("/api/send", limitSend, (c) => c.text("ok"));
    return (key: string) =>
      app.request(`/api/send?key=${key}`, { method: "POST" }, { SEND_LIMITER: limiter });
  }

  it("AC-16-9 同じ鍵で上限を超えたら 429 で断り、ほかの鍵は断らない", async () => {
    const limiter = fakeLimiter(1);
    const send = sendWith(limiter);
    expect((await send("a")).status).toBe(200);
    const res = await send("a");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(String(SEND_LIMIT_PERIOD));
    expect((await send("b")).status).toBe(200);
    expect(limiter.limit).toHaveBeenCalledWith({ key: "b" });
  });
});
