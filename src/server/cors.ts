import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./auth";

/** デスクトップアプリのオリジン（design.md 14 章）。mac と Windows で形が違う。 */
export const APP_ORIGINS = ["tauri://localhost", "http://tauri.localhost"] as const;

export function isAppOrigin(origin: string | undefined): origin is string {
  return origin !== undefined && (APP_ORIGINS as readonly string[]).includes(origin);
}

const ALLOW_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE";
const ALLOW_HEADERS = "Authorization, Content-Type";

function addVary(res: Response): void {
  const vary = res.headers.get("vary");
  if (!vary) res.headers.set("vary", "Origin");
  else if (!vary.toLowerCase().includes("origin")) res.headers.set("vary", `${vary}, Origin`);
}

/**
 * アプリのオリジンにだけ CORS を返す（T-92、design.md 14 章）。
 * 資格情報付きの CORS は許さない。ほかのオリジンには何も返さないので、ブラウザが読み出しを止める。
 */
export const cors: MiddlewareHandler<AppEnv> = async (c, next) => {
  const origin = c.req.header("origin");
  const allowed = isAppOrigin(origin);

  if (c.req.method === "OPTIONS") {
    if (allowed) {
      c.header("access-control-allow-origin", origin);
      c.header("access-control-allow-methods", ALLOW_METHODS);
      c.header("access-control-allow-headers", ALLOW_HEADERS);
      c.header("access-control-max-age", "600");
      c.header("vary", "Origin");
    }
    return c.body(null, 204);
  }

  await next();
  // WebSocket への切り替え（101）の応答は、ヘッダーを変えられない
  if (allowed && c.res.status !== 101) {
    c.res.headers.set("access-control-allow-origin", origin);
    addVary(c.res);
  }
};
