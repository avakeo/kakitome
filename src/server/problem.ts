import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** エラーを Problem Details（RFC 9457）の形で返す。 */
export function problem(
  c: Context,
  status: ContentfulStatusCode,
  title: string,
  extra: Record<string, unknown> = {},
) {
  return c.body(JSON.stringify({ type: "about:blank", title, status, ...extra }), status, {
    "content-type": "application/problem+json",
  });
}
