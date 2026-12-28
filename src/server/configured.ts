import { createMiddleware } from "hono/factory";

/**
 * RP_ID と ORIGINS がない Worker は、すべてのリクエストに 503 を返す。
 * 配る形の設定（env.selfhost）はアドレスを書かず、アプリが公開のときに --var で渡す。
 * 渡し忘れたまま動かすと、つなぎ間違いに気づけないため（design.md 15 章）
 */
export const requireConfigured = createMiddleware<{
  Bindings: { RP_ID?: string; ORIGINS?: string };
}>(async (c, next) => {
  if (!c.env?.RP_ID || !c.env?.ORIGINS) {
    return c.text("kakitome のアドレスが設定されていません", 503);
  }
  await next();
});
