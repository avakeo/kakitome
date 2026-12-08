import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { createAuthenticator } from "../board/test-authenticator";
import { ORIGIN, setupTokenFor } from "../board/test-helpers";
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
