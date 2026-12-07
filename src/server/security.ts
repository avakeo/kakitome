import type { MiddlewareHandler } from "hono";
import { readConfig } from "../board/webauthn";
import { SECURITY_HEADERS } from "../domain/security-headers";
import type { AppEnv } from "./auth";
import { problem } from "./problem";

/** すべての応答に、セキュリティのヘッダーを付ける（design.md 9 章）。 */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.res.headers.set(name, value);
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

/**
 * 書き込みの API は、Origin が自分のオリジンのときだけ受け付ける（CSRF。AC-8-2）。
 * 本文は JSON かマルチパート（画像）だけにする。
 */
export const checkOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();
  const origin = c.req.header("origin");
  if (!origin || !readConfig(c.env).origins.includes(origin)) {
    return problem(c, 403, "このオリジンからの書き込みは受け付けません");
  }
  if (BODY_METHODS.has(c.req.method)) {
    const type = (c.req.header("content-type") ?? "").toLowerCase();
    if (!type.startsWith("application/json") && !type.startsWith("multipart/form-data")) {
      return problem(c, 415, "本文は JSON かマルチパートで送ってください");
    }
  }
  return next();
};
