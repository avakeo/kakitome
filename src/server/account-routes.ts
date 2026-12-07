import { Hono } from "hono";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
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
