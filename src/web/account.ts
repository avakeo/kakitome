import type { Settings } from "../domain/validation";
import type { ApiResult } from "./api";
import type { AuthResult } from "./auth";
import { authMessage, deviceLabel } from "./auth";

export type PasskeyView = {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
};
export type SessionView = {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number;
  current: boolean;
};
export type SendKeyView = {
  id: string;
  label: string;
  slot: number;
  createdAt: number;
  lastUsedAt: number | null;
};

/** 設定の画面から呼ぶ操作。確かめ直しが要る操作は、要るときに 403 を返す。テストでは偽物に差し替える。 */
export interface Account {
  getSettings(): Promise<ApiResult<Settings>>;
  putSettings(settings: Settings): Promise<ApiResult<Settings>>;
  listPasskeys(): Promise<ApiResult<PasskeyView[]>>;
  addPasskey(): Promise<ApiResult<undefined>>;
  deletePasskey(id: string): Promise<ApiResult<undefined>>;
  regenerateRecoveryCodes(): Promise<ApiResult<{ recoveryCodes: string[] }>>;
  listSessions(): Promise<ApiResult<SessionView[]>>;
  revokeSession(id: string): Promise<ApiResult<undefined>>;
  listSendKeys(): Promise<ApiResult<SendKeyView[]>>;
  /** 送信用の鍵を作る。生の鍵（token）が返るのは、この 1 回だけ（AC-16-8）。 */
  createSendKey(input: {
    label: string;
    slot: number;
  }): Promise<ApiResult<{ token: string; key: SendKeyView }>>;
  revokeSendKey(id: string): Promise<ApiResult<undefined>>;
  /** パスキーで確かめ直す。5 分のあいだ、確かめ直しが要る操作ができる。 */
  reauth(): Promise<AuthResult>;
  logout(): Promise<ApiResult<undefined>>;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
    if (res.status === 204) return { ok: true, value: undefined as T };
    const json: unknown = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, problem: { status: res.status, ...(json as object) } };
    return { ok: true, value: json as T };
  } catch {
    return { ok: false, problem: { status: 0, type: "network" } };
  }
}

const passkeyError = (error: unknown) =>
  error instanceof Error && error.name === "NotAllowedError"
    ? "パスキーの操作が取り消されたか、時間切れになりました"
    : "パスキーを使えませんでした";

export const browserAccount: Account = {
  getSettings: () => call("GET", "/api/settings"),
  putSettings: (settings) => call("PUT", "/api/settings", settings),
  listPasskeys: () => call("GET", "/api/passkeys"),
  async addPasskey() {
    const options = await call<unknown>("POST", "/api/passkeys/options", {});
    if (!options.ok) return options;
    const { startRegistration } = await import("@simplewebauthn/browser");
    let response: unknown;
    try {
      response = await startRegistration({ optionsJSON: options.value as never });
    } catch (error) {
      return { ok: false, problem: { status: 0, title: passkeyError(error) } };
    }
    return call("POST", "/api/passkeys", { response, label: deviceLabel(navigator.userAgent) });
  },
  deletePasskey: (id) => call("DELETE", `/api/passkeys/${encodeURIComponent(id)}`),
  regenerateRecoveryCodes: () => call("POST", "/api/recovery-codes", {}),
  listSessions: () => call("GET", "/api/sessions"),
  revokeSession: (id) => call("DELETE", `/api/sessions/${encodeURIComponent(id)}`),
  listSendKeys: () => call("GET", "/api/send-keys"),
  createSendKey: (input) => call("POST", "/api/send-keys", input),
  revokeSendKey: (id) => call("DELETE", `/api/send-keys/${encodeURIComponent(id)}`),
  async reauth() {
    const options = await call<unknown>("POST", "/api/auth/reauth/options", {});
    if (!options.ok) return { ok: false, message: authMessage(options.problem) };
    const { startAuthentication } = await import("@simplewebauthn/browser");
    let response: unknown;
    try {
      response = await startAuthentication({ optionsJSON: options.value as never });
    } catch (error) {
      return { ok: false, message: passkeyError(error) };
    }
    const verified = await call("POST", "/api/auth/reauth/verify", { response });
    return verified.ok ? { ok: true } : { ok: false, message: authMessage(verified.problem) };
  },
  logout: () => call("POST", "/api/auth/logout", {}),
};
