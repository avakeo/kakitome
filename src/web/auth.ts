import type { Problem } from "./messages";

export type AuthResult = { ok: true } | { ok: false; message: string };
export type SetupResult = { ok: true; recoveryCodes: string[] } | { ok: false; message: string };

/** ログインまわりの操作。テストでは偽物に差し替える。 */
export interface Auth {
  /** ログインしているか。サーバーにつながらなければ "error"。 */
  session(): Promise<"in" | "out" | "error">;
  /** パスキーでログインする。 */
  login(): Promise<AuthResult>;
  /** 回復コードでログインする。 */
  recover(code: string): Promise<AuthResult>;
  /** 設定トークンを使って、最初のパスキーを登録する。成功したら回復コードを返す。 */
  setup(token: string): Promise<SetupResult>;
}

/** この端末の名前。ログイン中の端末の一覧で見分けるのに使う（F13）。 */
export function deviceLabel(userAgent: string): string {
  const os = [
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Mac OS X|Macintosh/, "Mac"],
    [/Windows/, "Windows"],
    [/Linux/, "Linux"],
  ].find(([pattern]) => (pattern as RegExp).test(userAgent))?.[1];
  const browser = [
    [/Edg\//, "Edge"],
    [/Firefox\//, "Firefox"],
    [/Chrome\//, "Chrome"],
    [/Safari\//, "Safari"],
  ].find(([pattern]) => (pattern as RegExp).test(userAgent))?.[1];
  return [os, browser].filter(Boolean).join(" の ") || "不明な端末";
}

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

/** ログインまわりの失敗を、画面に出す文言にする。サーバーの title は日本語で書いてある。 */
export function authMessage(problem: Problem): string {
  if (problem.type === "network") return "サーバーにつながりませんでした";
  return problem.title ?? `うまくいきませんでした（${problem.status}）`;
}

/** パスキーの操作が取り消されたり、失敗したりしたとき。 */
export function passkeyMessage(error: unknown): string {
  if (error instanceof Error && error.name === "NotAllowedError") {
    return "パスキーの操作が取り消されたか、時間切れになりました";
  }
  return "パスキーを使えませんでした";
}

const label = () => deviceLabel(navigator.userAgent);

export const browserAuth: Auth = {
  async session() {
    try {
      const res = await fetch("/api/session");
      if (res.ok) return "in";
      return res.status === 401 ? "out" : "error";
    } catch {
      return "error";
    }
  },

  async login() {
    const options = await post("/api/auth/login/options", {});
    if (!options.ok) return { ok: false, message: authMessage(options.problem) };
    const { startAuthentication } = await import("@simplewebauthn/browser");
    let response: unknown;
    try {
      response = await startAuthentication({ optionsJSON: options.json as never });
    } catch (error) {
      return { ok: false, message: passkeyMessage(error) };
    }
    const verified = await post("/api/auth/login/verify", { response, label: label() });
    return verified.ok ? { ok: true } : { ok: false, message: authMessage(verified.problem) };
  },

  async recover(code) {
    const result = await post("/api/auth/recovery", { code, label: label() });
    return result.ok ? { ok: true } : { ok: false, message: authMessage(result.problem) };
  },

  async setup(token) {
    const options = await post("/api/auth/setup/options", { token });
    if (!options.ok) return { ok: false, message: authMessage(options.problem) };
    const { startRegistration } = await import("@simplewebauthn/browser");
    let response: unknown;
    try {
      response = await startRegistration({ optionsJSON: options.json as never });
    } catch (error) {
      return { ok: false, message: passkeyMessage(error) };
    }
    const verified = await post("/api/auth/setup/verify", { token, response, label: label() });
    if (!verified.ok) return { ok: false, message: authMessage(verified.problem) };
    return {
      ok: true,
      recoveryCodes: (verified.json as { recoveryCodes: string[] }).recoveryCodes,
    };
  },
};
