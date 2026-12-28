import { type AppDevice, isAppDevice, isLoopbackPort, isPkceValue } from "./app-auth";

/** アプリのログインの画面（T-93、design.md 14 章）。 */
export type AppLoginPurpose = "login" | "reauth";

export type AppLoginParams = {
  port: number;
  state: string;
  codeChallenge: string;
  device: AppDevice;
  purpose: AppLoginPurpose;
  /** 確かめ直しのときだけ、どのアプリのセッションを確かめ直すか。 */
  sessionId: string | null;
};

export type AppLoginQuery = { ok: true; params: AppLoginParams } | { ok: false; error: string };

/** state は base64url などの短い乱数。改行などは受け付けない。 */
const STATE_PATTERN = /^[A-Za-z0-9._~-]{16,200}$/;
const SESSION_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** 戻り先を外へ変えようとする名前。1 つでも付いていたら断る。 */
const REDIRECT_KEYS = ["redirect", "redirect_uri", "redirect_url", "host", "origin"] as const;

const KEYS = ["port", "state", "code_challenge", "device", "purpose", "session"] as const;

const INVALID = "アプリのログインの URL が正しくありません。アプリから開き直してください";

/**
 * `/app-login` の URL を読む（T-93）。
 * 戻り先は `http://127.0.0.1:<番号>/callback` だけなので、外の戻り先を受け取る名前は使わない。
 */
export function parseAppLoginQuery(query: URLSearchParams): AppLoginQuery {
  // 同じ名前の値が 2 つある URL は、どちらを使うか決めずに断る
  for (const key of KEYS) {
    if (query.getAll(key).length > 1) return { ok: false, error: INVALID };
  }
  for (const key of REDIRECT_KEYS) {
    if (query.has(key)) return { ok: false, error: INVALID };
  }

  const port = Number(query.get("port"));
  const state = query.get("state") ?? "";
  const codeChallenge = query.get("code_challenge") ?? "";
  const device = query.get("device");
  const rawPurpose = query.get("purpose");
  const session = query.get("session");

  if (!isLoopbackPort(port)) return { ok: false, error: INVALID };
  if (!STATE_PATTERN.test(state)) return { ok: false, error: INVALID };
  if (!isPkceValue(codeChallenge)) return { ok: false, error: INVALID };
  if (!isAppDevice(device)) return { ok: false, error: INVALID };

  const purpose: AppLoginPurpose = rawPurpose === "reauth" ? "reauth" : "login";
  if (rawPurpose !== null && rawPurpose !== "login" && rawPurpose !== "reauth") {
    return { ok: false, error: INVALID };
  }

  if (purpose === "reauth") {
    if (session === null || !SESSION_PATTERN.test(session)) return { ok: false, error: INVALID };
    return {
      ok: true,
      params: { port, state, codeChallenge, device, purpose, sessionId: session },
    };
  }
  return {
    ok: true,
    params: { port, state, codeChallenge, device, purpose: "login", sessionId: null },
  };
}

/** 認可コードを返す先。ホストは必ず 127.0.0.1 にする（design.md 14 章）。 */
export function appLoginCallbackUrl(
  params: Pick<AppLoginParams, "port">,
  code: string,
  state: string,
): string {
  const query = new URLSearchParams({ code, state });
  return `http://127.0.0.1:${params.port}/callback?${query.toString()}`;
}
