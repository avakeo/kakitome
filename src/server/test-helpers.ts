import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { createAuthenticator } from "../board/test-authenticator";
import { ORIGIN, setupTokenFor } from "../board/test-helpers";
import { newPkceVerifier, pkceChallenge } from "../domain/app-auth";
import { boardStub } from "./board";

export { ORIGIN };

export function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

export function get(path: string, headers: Record<string, string> = {}) {
  return exports.default.fetch(`${ORIGIN}${path}`, { headers });
}

/** Set-Cookie から、リクエストの Cookie ヘッダーに入れる部分を取り出す。 */
export function cookieOf(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

/** 設定トークンで最初のパスキーを登録し、パスキーとログインした Cookie を返す。name ごとに別の設定トークンを使う。 */
export async function registerFirstPasskey(name = "server-test") {
  const token = setupTokenFor(name);
  await runInDurableObject(boardStub(env), (instance) => {
    instance.setupToken = () => token;
  });
  const authenticator = await createAuthenticator();
  const options = await (await post("/api/auth/setup/options", { token })).json();
  const response = await authenticator.register(
    options as Parameters<typeof authenticator.register>[0],
    ORIGIN,
  );
  const res = await post("/api/auth/setup/verify", { token, response, label: "Mac" });
  const { recoveryCodes } = await res.json<{ recoveryCodes: string[] }>();
  return { authenticator, cookie: cookieOf(res), recoveryCodes };
}

/** アプリのログインを 1 つ行い、アクセストークンとリフレッシュトークンを返す（T-91）。 */
export async function appTokensForTest(name = "app-token") {
  const registered = await registerFirstPasskey(name);
  const port = 49152;
  const verifier = newPkceVerifier();
  const codeChallenge = await pkceChallenge(verifier);
  const options = await (
    await post("/api/app/authorize/options", { port, codeChallenge, device: "mac" })
  ).json();
  const response = await registered.authenticator.authenticate(
    options as Parameters<typeof registered.authenticator.authenticate>[0],
    ORIGIN,
  );
  const { code } = await (
    await post("/api/app/authorize/verify", { port, codeChallenge, device: "mac", response })
  ).json<{ code: string }>();
  const tokens = await (await post("/api/app/token", { code, codeVerifier: verifier })).json<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }>();
  return { ...registered, tokens };
}
