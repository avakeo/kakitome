/**
 * すべての応答に付けるセキュリティのヘッダー（design.md 9 章）。
 * API は Worker が付け、画面のファイルは public/_headers で付ける。両方の値は scripts/headers.test.ts でそろえる。
 * connect-src の 'self' は、同じホストの wss: も含む（CSP Level 3）。
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
