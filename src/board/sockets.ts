/** WebSocket の接続ごとの添付データ（16KB まで。design.md 4 章、8 章）。 */
export type SocketAttachment = { sessionId: string; expiresAt: number; connectedAt: number };

/** 1 つのセッションでつなげる本数。 */
export const MAX_SOCKETS_PER_SESSION = 5;

/** 閉じるときのコード。4000 番台はアプリで決めてよい。 */
export const CLOSE_SESSION_ENDED = 4001;
export const CLOSE_TOO_MANY = 4002;
export const CLOSE_POLICY = 1008;

/** Worker が Board に、確かめたセッションの id を渡すヘッダー。外からの要求には付けさせない。 */
export const SESSION_HEADER = "x-kakitome-session";

export function sessionTag(sessionId: string): string {
  return `session:${sessionId}`;
}

export function attachmentOf(ws: WebSocket): SocketAttachment | null {
  const value = ws.deserializeAttachment() as SocketAttachment | null;
  return value && typeof value.sessionId === "string" ? value : null;
}
