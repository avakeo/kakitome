import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { type Context, Hono } from "hono";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { isObject, readJson } from "./json";
import { problem } from "./problem";

/** デスクトップアプリのログインとトークン（AC-14-7、AC-14-8、AC-14-9）。 */
export const appRoutes = new Hono<AppEnv>();

/** 締め出し中は 429 を返し、受け付けるまでの秒数を Retry-After に入れる（AC-8-12）。 */
function locked(c: Context<AppEnv>, retryAt: number) {
  c.header("retry-after", String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))));
  return problem(c, 429, "ログインに続けて失敗したため、しばらく受け付けません");
}

appRoutes.post("/authorize/options", async (c) => {
  const body = await readJson(c);
  if (!body) return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).appAuthorizeOptions({
    port: body.port,
    codeChallenge: body.codeChallenge,
    device: body.device,
    purpose: body.purpose,
    sessionId: body.sessionId,
  });
  if (!result.ok) {
    return result.error === "locked"
      ? locked(c, result.retryAt)
      : problem(c, 400, "戻り先の番号か PKCE の値が違います");
  }
  return c.json(result.options);
});

appRoutes.post("/authorize/verify", async (c) => {
  const body = await readJson(c);
  if (!body || !isObject(body.response)) return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).appAuthorizeVerify({
    port: body.port,
    codeChallenge: body.codeChallenge,
    device: body.device,
    purpose: body.purpose,
    sessionId: body.sessionId,
    response: body.response as unknown as AuthenticationResponseJSON,
  });
  if (!result.ok) {
    if (result.error === "locked") return locked(c, result.retryAt);
    return result.error === "invalid-request"
      ? problem(c, 400, "戻り先の番号か PKCE の値が違います")
      : problem(c, 401, "パスキーを確かめられませんでした");
  }
  c.header("cache-control", "no-store");
  return c.json({ code: result.code });
});

appRoutes.post("/token", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.code !== "string" || typeof body.codeVerifier !== "string") {
    return problem(c, 400, "本文の形が違います");
  }
  const result = await boardStub(c.env).exchangeAppCode({
    code: body.code,
    verifier: body.codeVerifier,
  });
  if (!result.ok) {
    return result.error === "invalid-request"
      ? problem(c, 400, "認可コードか PKCE の値の形が違います")
      : problem(c, 401, "認可コードか PKCE の値が違います");
  }
  c.header("cache-control", "no-store");
  if ("reauthenticated" in result) return c.json({ reauthenticated: true });
  return c.json(result.tokens);
});

appRoutes.post("/refresh", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.refreshToken !== "string") {
    return problem(c, 400, "本文の形が違います");
  }
  const result = await boardStub(c.env).refreshAppTokens(body.refreshToken);
  if (!result.ok) {
    return result.error === "invalid-request"
      ? problem(c, 400, "リフレッシュトークンの形が違います")
      : problem(c, 401, "リフレッシュトークンが違うか、期限が切れています");
  }
  c.header("cache-control", "no-store");
  return c.json(result.tokens);
});
