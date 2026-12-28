import type { AppLoginParams } from "../domain/app-login";
import { authMessage, passkeyMessage } from "./auth";
import type { Problem } from "./messages";

export type AppLoginResult = { ok: true; code: string } | { ok: false; message: string };
export type AppLoginAuthorize = (params: AppLoginParams) => Promise<AppLoginResult>;

async function post(
  path: string,
  body: unknown,
): Promise<{ ok: true; json: unknown } | { ok: false; problem: Problem }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json: unknown = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, problem: { status: res.status, ...(json as object) } };
    return { ok: true, json };
  } catch {
    return { ok: false, problem: { status: 0, type: "network" } };
  }
}

/**
 * ブラウザの画面から、アプリのログイン（または確かめ直し）にパスキーを使う（T-93）。
 * ブラウザでログイン済みでも、ここでは必ずパスキーを使う（AC-14-7）。
 */
export const browserAuthorizeAppLogin: AppLoginAuthorize = async (params) => {
  const body = {
    port: params.port,
    codeChallenge: params.codeChallenge,
    device: params.device,
    ...(params.purpose === "reauth" ? { purpose: "reauth", sessionId: params.sessionId } : {}),
  };
  const options = await post("/api/app/authorize/options", body);
  if (!options.ok) return { ok: false, message: authMessage(options.problem) };

  const { startAuthentication } = await import("@simplewebauthn/browser");
  let response: unknown;
  try {
    response = await startAuthentication({ optionsJSON: options.json as never });
  } catch (error) {
    return { ok: false, message: passkeyMessage(error) };
  }

  const verified = await post("/api/app/authorize/verify", { ...body, response });
  if (!verified.ok) return { ok: false, message: authMessage(verified.problem) };
  const code = (verified.json as { code?: unknown }).code;
  if (typeof code !== "string") return { ok: false, message: "認可コードを受け取れませんでした" };
  return { ok: true, code };
};
