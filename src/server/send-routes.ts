import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { ulid } from "../domain/ulid";
import { REAUTH_REQUIRED } from "./account-routes";
import { type AppEnv, readBearerToken } from "./auth";
import { boardStub } from "./board";
import { INVALID, writeProblem } from "./item-routes";
import { readJson } from "./json";
import { problem } from "./problem";
import { limitSend } from "./rate-limit";

type SendEnv = { Bindings: Env; Variables: { sendKey: { id: string; slot: number } } };

/** 送信用の鍵を確かめる。Cookie とアプリのトークンは見ない（AC-16-10）。 */
const requireSendKey = createMiddleware<SendEnv>(async (c, next) => {
  const token = readBearerToken(c.req.header("authorization"));
  const key = token ? await boardStub(c.env).authenticateSendKey(token) : null;
  if (!key) return problem(c, 401, "送信用の鍵が違うか、無効になっています");
  c.set("sendKey", key);
  return next();
});

/** iPhone の「ショートカット」から項目を追加する API（design.md 16 章）。 */
export const sendRoutes = new Hono<SendEnv>();

/**
 * テキストの項目を、鍵に決めたスロットに既定の寿命で追加する（AC-16-9）。
 * 「ショートカット」では ULID を作れないので、id はここで作る。応答に項目の中身は入れない。
 */
sendRoutes.post("/send", requireSendKey, limitSend, async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.text !== "string") return problem(c, 400, INVALID);
  const result = await boardStub(c.env).addText({
    id: ulid(Date.now()),
    slot: c.get("sendKey").slot,
    body: body.text,
  });
  return result.ok ? c.json({ ok: true }, 201) : writeProblem(c, result);
});

/** 送信用の鍵の管理。ログインしてから使う。 */
export const sendKeyRoutes = new Hono<AppEnv>();

sendKeyRoutes.get("/send-keys", async (c) => c.json(await boardStub(c.env).listSendKeys()));

sendKeyRoutes.post("/send-keys", async (c) => {
  const body = await readJson(c);
  if (!body) return problem(c, 400, INVALID);
  const result = await boardStub(c.env).createSendKey(c.get("session").id, {
    label: body.label,
    slot: body.slot,
  });
  if (result.ok) {
    c.header("cache-control", "no-store");
    return c.json({ token: result.token, key: result.key }, 201);
  }
  switch (result.error) {
    case "reauth-required":
      return problem(c, 403, REAUTH_REQUIRED);
    case "too-many":
      return problem(c, 409, "送信用の鍵は 5 個まで作れます", { type: "too-many-send-keys" });
    default:
      return problem(c, 400, INVALID, { type: result.error });
  }
});

/** 無効にする。漏れたときにすぐ止められるよう、確かめ直しは要らない（AC-16-11）。 */
sendKeyRoutes.delete("/send-keys/:id", async (c) => {
  const revoked = await boardStub(c.env).revokeSendKey(c.req.param("id"));
  return revoked ? c.body(null, 204) : problem(c, 404, "送信用の鍵が見つかりません");
});
