/** デスクトップアプリのログイン（AC-14-7、AC-14-8）。design.md 14 章。 */
export const APP_DEVICES = ["mac", "windows"] as const;
export type AppDevice = (typeof APP_DEVICES)[number];

/** 認可コードの期限（60 秒）。 */
export const APP_CODE_TTL_MS = 60 * 1000;
/** アクセストークンの期限（15 分）。 */
export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;
export const ACCESS_TOKEN_TTL_SECONDS = ACCESS_TOKEN_TTL_MS / 1000;

const PKCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isAppDevice(value: unknown): value is AppDevice {
  return value === "mac" || value === "windows";
}

/** 戻り先は `http://127.0.0.1:<番号>/callback` だけ。番号は 1024〜65535 の整数（design.md 14 章）。 */
export function isLoopbackPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/** PKCE の値（32 バイトの乱数を base64url にした 43 文字）。 */
export function isPkceValue(value: unknown): value is string {
  return typeof value === "string" && PKCE_PATTERN.test(value);
}

export function newPkceVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** PKCE の S256。検証値の SHA-256 を base64url にする（RFC 7636）。 */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** ログイン中の端末の一覧に出す名前（AC-14-8）。 */
export function appSessionLabel(device: AppDevice): string {
  return `kakitome アプリ（${device}）`;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
