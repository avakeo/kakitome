import { ulid } from "../domain/ulid";

/** 送信用の鍵（design.md 16 章）。項目の追加だけができる。セッションとは表を分ける（AC-16-10）。 */
export const MAX_SEND_KEYS = 5;
/** 最後に使ってから（使っていなければ作ってから）この時間がたつと無効になる（AC-16-12）。 */
export const SEND_KEY_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
const LAST_USED_INTERVAL_MS = 60 * 1000;
const LABEL_MAX_LENGTH = 64;

/** 有効な鍵の条件。? には、今の時刻から SEND_KEY_IDLE_MS を引いた時刻を入れる。 */
const ACTIVE = "revoked_at IS NULL AND COALESCE(last_used_at, created_at) > ?";

export type SendKeyView = {
  id: string;
  label: string;
  slot: number;
  createdAt: number;
  lastUsedAt: number | null;
};

type SendKeyRecord = {
  id: string;
  label: string;
  slot: number;
  created_at: number;
  last_used_at: number | null;
};

/** 鍵の名前。前後の空白を取り、64 文字までにする。空なら null。 */
export function sendKeyLabel(label: unknown): string | null {
  const text = typeof label === "string" ? label.trim().slice(0, LABEL_MAX_LENGTH) : "";
  return text === "" ? null : text;
}

/** 鍵を足す。生の鍵は置かず、SHA-256 だけを置く。有効な鍵が 5 個あれば null。 */
export function insertSendKey(
  sql: SqlStorage,
  input: { tokenHash: string; label: string; slot: number },
  now: number,
): SendKeyView | null {
  // 無効にしたものと期限の切れたものは、ここで片付ける。残りはすべて有効な鍵
  sql.exec(`DELETE FROM send_keys WHERE NOT (${ACTIVE})`, now - SEND_KEY_IDLE_MS);
  const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM send_keys").one();
  if (n >= MAX_SEND_KEYS) return null;
  const id = ulid(now);
  sql.exec(
    "INSERT INTO send_keys (id, token_hash, label, slot, created_at) VALUES (?, ?, ?, ?, ?)",
    id,
    input.tokenHash,
    input.label,
    input.slot,
    now,
  );
  return { id, label: input.label, slot: input.slot, createdAt: now, lastUsedAt: null };
}

/** 有効な鍵を探し、使った時刻を残す。書き込みを減らすため、更新は 1 分に 1 回だけ。 */
export function useSendKey(
  sql: SqlStorage,
  tokenHash: string,
  now: number,
): { id: string; slot: number } | null {
  const record = sql
    .exec<SendKeyRecord>(
      `SELECT id, label, slot, created_at, last_used_at FROM send_keys
       WHERE token_hash = ? AND ${ACTIVE}`,
      tokenHash,
      now - SEND_KEY_IDLE_MS,
    )
    .toArray()[0];
  if (!record) return null;
  if (record.last_used_at === null || now - record.last_used_at >= LAST_USED_INTERVAL_MS) {
    sql.exec("UPDATE send_keys SET last_used_at = ? WHERE id = ?", now, record.id);
  }
  return { id: record.id, slot: record.slot };
}

/** 有効な鍵の一覧。鍵のハッシュは返さない（AC-16-11）。 */
export function listActiveSendKeys(sql: SqlStorage, now: number): SendKeyView[] {
  return sql
    .exec<SendKeyRecord>(
      `SELECT id, label, slot, created_at, last_used_at FROM send_keys
       WHERE ${ACTIVE} ORDER BY created_at, id`,
      now - SEND_KEY_IDLE_MS,
    )
    .toArray()
    .map((record) => ({
      id: record.id,
      label: record.label,
      slot: record.slot,
      createdAt: record.created_at,
      lastUsedAt: record.last_used_at,
    }));
}

/** 鍵を無効にする。有効な鍵がなければ false。 */
export function revokeSendKey(sql: SqlStorage, id: string, now: number): boolean {
  const cursor = sql.exec(
    `UPDATE send_keys SET revoked_at = ? WHERE id = ? AND ${ACTIVE}`,
    now,
    id,
    now - SEND_KEY_IDLE_MS,
  );
  return cursor.rowsWritten > 0;
}
