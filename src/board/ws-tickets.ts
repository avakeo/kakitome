/** WebSocket のチケット（design.md 14 章）。30 秒だけ置き、1 回使ったら消す。 */
export const WS_TICKET_TTL_MS = 30 * 1000;
export const WS_TICKET_TTL_SECONDS = WS_TICKET_TTL_MS / 1000;

/** チケットを置く。生のチケットは置かず、SHA-256 だけを置く。期限の切れたものはここで片付ける。 */
export function insertWsTicket(
  sql: SqlStorage,
  input: { ticketHash: string; sessionId: string },
  now: number,
): void {
  sql.exec("DELETE FROM ws_tickets WHERE expires_at <= ?", now);
  sql.exec(
    "INSERT INTO ws_tickets (ticket_hash, session_id, expires_at) VALUES (?, ?, ?)",
    input.ticketHash,
    input.sessionId,
    now + WS_TICKET_TTL_MS,
  );
}

/** チケットを使う。期限切れ、使い終わったものなら null。使ったチケットは必ず消える（1 回だけ）。 */
export function takeWsTicket(sql: SqlStorage, ticketHash: string, now: number): string | null {
  const row = sql
    .exec<{ session_id: string }>(
      "DELETE FROM ws_tickets WHERE ticket_hash = ? AND expires_at > ? RETURNING session_id",
      ticketHash,
      now,
    )
    .toArray()[0];
  return row?.session_id ?? null;
}
