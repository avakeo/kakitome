export const SESSION_COOKIE = "__Host-kakitome";
const ATTRIBUTES = "HttpOnly; Secure; SameSite=Strict; Path=/";

/** セッションの Cookie。期限はログインから 30 日で固定する（AC-8-4）。 */
export function sessionCookie(token: string, expiresAt: number): string {
  return `${SESSION_COOKIE}=${token}; ${ATTRIBUTES}; Expires=${new Date(expiresAt).toUTCString()}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

export function readSessionToken(header: string | null): string | null {
  if (!header) return null;
  for (const pair of header.split(";")) {
    const [name, ...rest] = pair.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return null;
}
