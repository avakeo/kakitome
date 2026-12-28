import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { type Context, Hono } from "hono";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { clearSessionCookie, sessionCookie } from "./cookie";
import { isObject, readJson } from "./json";
import { problem } from "./problem";

export const authRoutes = new Hono<AppEnv>();

/** 締め出し中は 429 を返し、受け付けるまでの秒数を Retry-After に入れる（AC-8-12）。 */
function locked(c: Context<AppEnv>, retryAt: number) {
  c.header("retry-after", String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))));
  return problem(c, 429, "ログインに続けて失敗したため、しばらく受け付けません");
}

function label(body: Record<string, unknown>): string {
  return typeof body.label === "string" ? body.label : "";
}

authRoutes.post("/setup/options", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.token !== "string") return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).setupOptions({ token: body.token });
  if (!result.ok) {
    return result.error === "locked"
      ? locked(c, result.retryAt)
      : problem(c, 401, "設定トークンが違うか、使用済みです");
  }
  return c.json(result.options);
});

authRoutes.post("/setup/verify", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.token !== "string" || !isObject(body.response)) {
    return problem(c, 400, "本文の形が違います");
  }
  const result = await boardStub(c.env).setupVerify({
    token: body.token,
    response: body.response as unknown as RegistrationResponseJSON,
    label: label(body),
  });
  if (!result.ok) {
    if (result.error === "locked") return locked(c, result.retryAt);
    return result.error === "invalid-token"
      ? problem(c, 401, "設定トークンが違うか、使用済みです")
      : problem(c, 400, "パスキーを確かめられませんでした");
  }
  c.header("set-cookie", sessionCookie(result.token, result.session.expiresAt));
  // 回復コードは、この応答で 1 回だけ見せる。どこにも残さない
  c.header("cache-control", "no-store");
  return c.json({ recoveryCodes: result.recoveryCodes });
});

authRoutes.post("/login/options", async (c) => {
  const result = await boardStub(c.env).loginOptions();
  return c.json(result.options);
});

authRoutes.post("/login/verify", async (c) => {
  const body = await readJson(c);
  if (!body || !isObject(body.response)) return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).loginVerify({
    response: body.response as unknown as AuthenticationResponseJSON,
    label: label(body),
  });
  if (!result.ok) {
    return result.error === "locked"
      ? locked(c, result.retryAt)
      : problem(c, 401, "パスキーを確かめられませんでした");
  }
  c.header("set-cookie", sessionCookie(result.token, result.session.expiresAt));
  c.header("cache-control", "no-store");
  return c.json({ session: result.session });
});

authRoutes.post("/recovery", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.code !== "string") return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).recoveryLogin({ code: body.code, label: label(body) });
  if (!result.ok) {
    return result.error === "locked"
      ? locked(c, result.retryAt)
      : problem(c, 401, "回復コードが違うか、使用済みです");
  }
  c.header("set-cookie", sessionCookie(result.token, result.session.expiresAt));
  c.header("cache-control", "no-store");
  return c.json({ session: result.session });
});

// 確かめ直し（ログインが要る。PUBLIC_PATHS に入れない）
authRoutes.post("/reauth/options", async (c) => {
  const result = await boardStub(c.env).reauthOptions();
  return c.json(result.options);
});

authRoutes.post("/reauth/verify", async (c) => {
  const body = await readJson(c);
  if (!body || !isObject(body.response)) return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).reauthVerify({
    sessionId: c.get("session").id,
    response: body.response as unknown as AuthenticationResponseJSON,
  });
  if (!result.ok) return problem(c, 401, "パスキーを確かめられませんでした");
  return c.body(null, 204);
});

/** ログアウト：セッションを無効にし、Cookie と、この端末に残った画像のキャッシュを消す（AC-8-14）。 */
authRoutes.post("/logout", async (c) => {
  await boardStub(c.env).revokeSession(c.get("session").id);
  c.header("set-cookie", clearSessionCookie());
  c.header("clear-site-data", '"cache"');
  return c.body(null, 204);
});
