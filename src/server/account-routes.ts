import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Hono } from "hono";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { isObject, readJson } from "./json";
import { problem } from "./problem";

/** ログインしてから使う、パスキー、回復コード、端末の API。 */
export const accountRoutes = new Hono<AppEnv>();

export const REAUTH_REQUIRED = "パスキーで確かめ直してから、5 分以内に操作してください";

accountRoutes.post("/recovery-codes", async (c) => {
  const result = await boardStub(c.env).regenerateRecoveryCodes(c.get("session").id);
  if (!result.ok) return problem(c, 403, REAUTH_REQUIRED);
  c.header("cache-control", "no-store");
  return c.json({ recoveryCodes: result.recoveryCodes });
});

accountRoutes.get("/passkeys", async (c) => c.json(await boardStub(c.env).listPasskeys()));

accountRoutes.post("/passkeys/options", async (c) => {
  const result = await boardStub(c.env).addPasskeyOptions(c.get("session").id);
  if (!result.ok) return problem(c, 403, REAUTH_REQUIRED);
  return c.json(result.options);
});

accountRoutes.post("/passkeys", async (c) => {
  const body = await readJson(c);
  if (!body || !isObject(body.response)) return problem(c, 400, "本文の形が違います");
  const result = await boardStub(c.env).addPasskeyVerify({
    sessionId: c.get("session").id,
    response: body.response as unknown as RegistrationResponseJSON,
    label: typeof body.label === "string" ? body.label : "",
  });
  if (!result.ok) {
    return result.error === "reauth-required"
      ? problem(c, 403, REAUTH_REQUIRED)
      : problem(c, 400, "パスキーを確かめられませんでした");
  }
  return c.body(null, 201);
});

accountRoutes.delete("/passkeys/:id", async (c) => {
  const result = await boardStub(c.env).deletePasskey(c.get("session").id, c.req.param("id"));
  if (result.ok) return c.body(null, 204);
  if (result.error === "reauth-required") return problem(c, 403, REAUTH_REQUIRED);
  if (result.error === "last-passkey") return problem(c, 409, "最後の 1 つのパスキーは消せません");
  return problem(c, 404, "パスキーが見つかりません");
});
