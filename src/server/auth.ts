import type { MiddlewareHandler } from "hono";
import type { SessionView } from "../board/sessions";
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
]);

export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path)) return next();
  const token = readSessionToken(c.req.header("cookie") ?? null);
  const session = token ? await boardStub(c.env).authenticate(token) : null;
  if (!session) return problem(c, 401, "ログインが必要です");
  c.set("session", session);
  return next();
};
