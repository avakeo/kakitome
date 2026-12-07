import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Hono } from "hono";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { sessionCookie } from "./cookie";
import { isObject, readJson } from "./json";
import { problem } from "./problem";

export const authRoutes = new Hono<AppEnv>();

authRoutes.post("/setup/options", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.token !== "string") return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).setupOptions({ token: body.token });
  if (!result.ok) return problem(c, 401, "設定トークンが違うか、使用済みです");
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
    label: typeof body.label === "string" ? body.label : "",
  });
  if (!result.ok) {
    return result.error === "invalid-token"
      ? problem(c, 401, "設定トークンが違うか、使用済みです")
      : problem(c, 400, "パスキーを確かめられませんでした");
  }
  c.header("set-cookie", sessionCookie(result.token, result.session.expiresAt));
  // 回復コードは、この応答で 1 回だけ見せる。どこにも残さない
  c.header("cache-control", "no-store");
  return c.json({ recoveryCodes: result.recoveryCodes });
});
