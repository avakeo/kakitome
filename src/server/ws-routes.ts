import { Hono } from "hono";
import { SESSION_HEADER } from "../board/sockets";
import { WS_TICKET_TTL_SECONDS } from "../board/ws-tickets";
import { type AppEnv, readBearerToken } from "./auth";
import { boardStub } from "./board";
import { readSessionToken } from "./cookie";
import { isAppOrigin } from "./cors";
import { problem } from "./problem";
import { isAllowedOrigin } from "./security";

export const wsRoutes = new Hono<AppEnv>();

/**
 * WebSocket への切り替え。Cookie のときは requireSession の代わりにここで確かめる。
 * ブラウザは WebSocket に CORS をかけず Cookie も送るので、Origin をここで確かめる（CSWSH）。
 * アプリは Bearer で取った 1 回だけのチケットを URL に付け、アプリのオリジンからだけつなぐ（T-92）。
 */
wsRoutes.get("/ws", async (c) => {
  const ticket = c.req.query("ticket");
  let sessionId: string;
  if (ticket !== undefined) {
    if (!isAppOrigin(c.req.header("origin"))) {
      return problem(c, 403, "このオリジンからの接続は受け付けません");
    }
    const taken = await boardStub(c.env).takeWsTicket(ticket);
    if (!taken) return problem(c, 401, "ログインが必要です");
    sessionId = taken;
  } else {
    if (!isAllowedOrigin(c.env, c.req.header("origin"))) {
      return problem(c, 403, "このオリジンからの接続は受け付けません");
    }
    const token = readSessionToken(c.req.header("cookie") ?? null);
    const session = token ? await boardStub(c.env).authenticate(token, "browser") : null;
    if (!session) return problem(c, 401, "ログインが必要です");
    sessionId = session.id;
  }

  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    return problem(c, 426, "WebSocket で接続してください");
  }
  // 外から来たヘッダーは渡さず、確かめたセッションの id だけを Board に渡す
  const request = new Request("https://board.internal/ws", {
    headers: { upgrade: "websocket", [SESSION_HEADER]: sessionId },
  });
  return boardStub(c.env).fetch(request);
});

/** アプリの Bearer に、1 回だけ使える WebSocket のチケットを渡す（T-92）。 */
wsRoutes.post("/ws/ticket", async (c) => {
  if (readBearerToken(c.req.header("authorization")) === null) {
    return problem(c, 401, "アプリのアクセストークンが必要です");
  }
  const ticket = await boardStub(c.env).issueWsTicket(c.get("session").id);
  c.header("cache-control", "no-store");
  return c.json({ ticket, expiresIn: WS_TICKET_TTL_SECONDS });
});
