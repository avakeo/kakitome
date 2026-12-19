import type { MiddlewareHandler } from "hono";
import { readConfig } from "../board/webauthn";
import { SECURITY_HEADERS } from "../domain/security-headers";
import type { AppEnv } from "./auth";
import { readBearerToken } from "./auth";
import { problem } from "./problem";

/** すべての応答に、セキュリティのヘッダーを付ける（design.md 9 章）。 */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  // WebSocket への切り替え（101）の応答は、ヘッダーを変えられない
  if (c.res.status === 101) return;
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.res.headers.set(name, value);
};

/** Origin が自分のオリジンか。 */
export function isAllowedOrigin(env: Env, origin: string | undefined): boolean {
  return origin !== undefined && readConfig(env).origins.includes(origin);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

/**
 * アプリ（Rust）が直接呼ぶトークンの API。ブラウザではないので Origin が付かない。
 * Cookie を使わず、本文の認可コードと PKCE の検証値、またはリフレッシュトークンで確かめるので、
 * CSRF の Origin の確認は要らない（design.md 14 章）。
 */
const APP_TOKEN_PATHS = new Set(["/api/app/token", "/api/app/refresh"]);

/**
 * iPhone の「ショートカット」が呼ぶ API。ブラウザではないので Origin が付かない。
 * Cookie を見ず、送信用の鍵だけで確かめるので、CSRF の Origin の確認は要らない（design.md 16 章）。
 */
const SEND_PATH = "/api/send";

/**
 * 書き込みの API は、Origin が自分のオリジンのときだけ受け付ける（CSRF。AC-8-2）。
 * 形の正しい Bearer のリクエストにはブラウザの資格情報がないので、Origin は確かめない（T-92）。
 * 本文は JSON かマルチパート（画像）だけにする。
 */
export const checkOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();
  const origin = c.req.header("origin");
  const skipOrigin =
    readBearerToken(c.req.header("authorization")) !== null ||
    APP_TOKEN_PATHS.has(c.req.path) ||
    c.req.path === SEND_PATH;
  if (!skipOrigin && !isAllowedOrigin(c.env, origin)) {
    return problem(c, 403, "このオリジンからの書き込みは受け付けません");
  }
  // 本文があるときだけ、種類を確かめる（本文のない POST は中身を見ない）。
  // WebKit（mac のアプリ）は本文のない POST も、長さ 0 の本文として送る
  const hasBody = c.req.raw.body !== null && c.req.header("content-length") !== "0";
  if (BODY_METHODS.has(c.req.method) && hasBody) {
    const type = (c.req.header("content-type") ?? "").toLowerCase();
    if (!type.startsWith("application/json") && !type.startsWith("multipart/form-data")) {
      return problem(c, 415, "本文は JSON かマルチパートで送ってください");
    }
  }
  return next();
};
