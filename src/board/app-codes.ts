import { APP_CODE_TTL_MS, type AppDevice } from "../domain/app-auth";

export type AppCode = {
  codeChallenge: string;
  port: number;
  device: AppDevice;
  purpose: "login" | "reauth";
  sessionId: string | null;
};

type AppCodeRecord = {
  code_challenge: string;
  port: number;
  device: AppDevice;
  purpose: "login" | "reauth";
  session_id: string | null;
};

/** 認可コードを 60 秒だけ置く（design.md 14 章）。生のコードは置かず、SHA-256 だけを置く。 */
export function insertAppCode(
  sql: SqlStorage,
  input: AppCode & { codeHash: string },
  now: number,
): void {
  sql.exec("DELETE FROM app_codes WHERE expires_at <= ?", now);
  sql.exec(
    `INSERT INTO app_codes (code_hash, code_challenge, port, device, purpose, session_id,
       created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    input.codeHash,
    input.codeChallenge,
    input.port,
    input.device,
    input.purpose,
    input.sessionId,
    now,
    now + APP_CODE_TTL_MS,
  );
}

/** 認可コードを使う。期限切れ、使用済みなら null。使ったコードは必ず使用済みにする（1 回だけ）。 */
export function takeAppCode(sql: SqlStorage, codeHash: string, now: number): AppCode | null {
  const record = sql
    .exec<AppCodeRecord>(
      `UPDATE app_codes SET used_at = ?
       WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?
       RETURNING code_challenge, port, device, purpose, session_id`,
      now,
      codeHash,
      now,
    )
    .toArray()[0];
  if (!record) return null;
  return {
    codeChallenge: record.code_challenge,
    port: record.port,
    device: record.device,
    purpose: record.purpose,
    sessionId: record.session_id,
  };
}
