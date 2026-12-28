import { newToken } from "./sessions";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** ログインのオプションはログインしなくても呼べるので、置いておく数に上限を付ける。 */
export const MAX_CHALLENGES = 50;
export type ChallengePurpose = "setup" | "login" | "reauth" | "add-passkey" | "app-login";

/**
 * 32 バイトの乱数のチャレンジを作り、5 分だけ置く。期限の切れたものはここで片付ける。
 * 50 個を超えるときは、古いものから消す。
 */
export function issueChallenge(sql: SqlStorage, purpose: ChallengePurpose, now: number): string {
  sql.exec("DELETE FROM challenges WHERE expires_at <= ?", now);
  sql.exec(
    `DELETE FROM challenges WHERE rowid IN (
       SELECT rowid FROM challenges ORDER BY expires_at, rowid
       LIMIT MAX(0, (SELECT COUNT(*) FROM challenges) - ?))`,
    MAX_CHALLENGES - 1,
  );
  const challenge = newToken();
  sql.exec(
    "INSERT INTO challenges (id, challenge, purpose, expires_at) VALUES (?, ?, ?, ?)",
    challenge,
    challenge,
    purpose,
    now + CHALLENGE_TTL_MS,
  );
  return challenge;
}

/**
 * チャレンジを使う。あれば必ず消すので、同じチャレンジは 1 回しか使えない。
 * 用途が違うもの、5 分を過ぎたものは false を返す。
 */
export function takeChallenge(
  sql: SqlStorage,
  challenge: string,
  purpose: ChallengePurpose,
  now: number,
): boolean {
  const row = sql
    .exec<{ purpose: string; expires_at: number }>(
      "DELETE FROM challenges WHERE id = ? RETURNING purpose, expires_at",
      challenge,
    )
    .toArray()[0];
  return row !== undefined && row.purpose === purpose && now < row.expires_at;
}
