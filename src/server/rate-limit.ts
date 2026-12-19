import { createMiddleware } from "hono/factory";
import { problem } from "./problem";

/** wrangler.jsonc の AUTH_LIMITER の period（秒）と合わせる。 */
export const AUTH_LIMIT_PERIOD = 60;

/**
 * ログインの API（/api/auth/*）を、IP ごとに Workers の Rate Limiting で絞る（design.md 7 章）。
 * Durable Object に届く前に断るので、総当たりの速さを落とせる。
 * 失敗の締め出し（全体で 5 回、AC-8-12）は Durable Object が別に数える。
 * cf-connecting-ip は Cloudflare を通ると必ず付き、送り手は書き換えられない。
 * 付いていないのはローカルの開発とテストだけなので、そのときは絞らない。
 */
export const limitAuth = createMiddleware<{ Bindings: { AUTH_LIMITER: RateLimit } }>(
  async (c, next) => {
    const ip = c.req.header("cf-connecting-ip");
    if (!ip) return next();
    const { success } = await c.env.AUTH_LIMITER.limit({ key: ip });
    if (!success) {
      c.header("retry-after", String(AUTH_LIMIT_PERIOD));
      return problem(c, 429, "試す回数が多すぎます。少し待ってから、もう一度試してください");
    }
    await next();
  },
);

/** wrangler.jsonc の SEND_LIMITER の period（秒）と合わせる。 */
export const SEND_LIMIT_PERIOD = 60;

/**
 * 送信用の鍵で送る API（/api/send）を、鍵ごとに絞る（design.md 16 章）。
 * 鍵が漏れたときに、項目を大量に足されるのを防ぐ。鍵を確かめたあとに使う。
 */
export const limitSend = createMiddleware<{
  Bindings: { SEND_LIMITER: RateLimit };
  Variables: { sendKey: { id: string; slot: number } };
}>(async (c, next) => {
  const { success } = await c.env.SEND_LIMITER.limit({ key: c.get("sendKey").id });
  if (!success) {
    c.header("retry-after", String(SEND_LIMIT_PERIOD));
    return problem(c, 429, "送る回数が多すぎます。少し待ってから、もう一度送ってください");
  }
  await next();
});
