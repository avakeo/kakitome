import { Hono } from "hono";
import { SESSION_HEADER } from "../board/sockets";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { problem } from "./problem";
import { isAllowedOrigin } from "./security";

export const wsRoutes = new Hono<AppEnv>();

/**
 * WebSocket への切り替え。ログインは requireSession が確かめる（AC-8-2）。
 * ブラウザは WebSocket に CORS をかけず Cookie も送るので、Origin をここで確かめる（CSWSH）。
 */
wsRoutes.get("/ws", async (c) => {
  if (!isAllowedOrigin(c.env, c.req.header("origin"))) {
    return problem(c, 403, "このオリジンからの接続は受け付けません");
  }
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    return problem(c, 426, "WebSocket で接続してください");
  }
  // 外から来たヘッダーは渡さず、確かめたセッションの id だけを Board に渡す
  const request = new Request("https://board.internal/ws", {
    headers: { upgrade: "websocket", [SESSION_HEADER]: c.get("session").id },
  });
  return boardStub(c.env).fetch(request);
});
