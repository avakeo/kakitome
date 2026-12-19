import type { MiddlewareHandler } from "hono";
import { isTokenShape, type SessionView } from "../board/sessions";
import { boardStub } from "./board";
import { readSessionToken } from "./cookie";
import { problem } from "./problem";

export type AppEnv = { Bindings: Env; Variables: { session: SessionView } };

/** ログインしなくても使える API。ほかはすべてログインが要る（AC-8-2）。 */
const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/auth/setup/options",
  "/api/auth/setup/verify",
  "/api/auth/login/options",
  "/api/auth/login/verify",
  "/api/auth/recovery",
  "/api/app/authorize/options",
  "/api/app/authorize/verify",
  "/api/app/token",
  "/api/app/refresh",
  // WebSocket は Cookie かチケットを、ws-routes の中で確かめる（T-92）
  "/api/ws",
  // 送信用の鍵を、send-routes の中で確かめる（T-116）
  "/api/send",
]);

/** Authorization: Bearer のアクセストークン。形が違えば null。 */
export function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, ...rest] = header.trim().split(" ");
  return scheme === "Bearer" && rest.length === 0 && token !== undefined && isTokenShape(token)
    ? token
    : null;
}

export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path)) return next();
  const authorization = c.req.header("authorization");
  let session: SessionView | null;
  if (authorization !== undefined) {
    // Authorization があれば Bearer だけで確かめる。Cookie には戻らない（CSRF を防ぐ）
    const token = readBearerToken(authorization);
    session = token ? await boardStub(c.env).authenticate(token, "app") : null;
  } else {
    const token = readSessionToken(c.req.header("cookie") ?? null);
    session = token ? await boardStub(c.env).authenticate(token, "browser") : null;
  }
  if (!session) return problem(c, 401, "ログインが必要です");
  c.set("session", session);
  return next();
};
