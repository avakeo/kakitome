export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

type ThrottleRecord = { failures: number; locked_until: number | null };

function read(sql: SqlStorage): ThrottleRecord {
  return (
    sql
      .exec<ThrottleRecord>("SELECT failures, locked_until FROM auth_throttle WHERE id = 1")
      .toArray()[0] ?? { failures: 0, locked_until: null }
  );
}

function write(sql: SqlStorage, record: ThrottleRecord, now: number): void {
  sql.exec(
    `INSERT INTO auth_throttle (id, failures, first_failed_at, locked_until) VALUES (1, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET failures = excluded.failures,
       first_failed_at = COALESCE(auth_throttle.first_failed_at, excluded.first_failed_at),
       locked_until = excluded.locked_until`,
    record.failures,
    now,
    record.locked_until,
  );
}

export type Attempt = { ok: true } | { ok: false; retryAt: number };

/**
 * ログインを試す前に、失敗の数を 1 つ増やす（失敗したものとして先に数える）。
 * 締め出し中なら増やさずに断る。5 回目を数えたら、そこから 15 分締め出す。
 * Durable Object は同期の処理を 1 件ずつ行うので、同時に送られても 5 回を超えて試せない（AC-8-12）。
 */
export function beginAttempt(sql: SqlStorage, now: number): Attempt {
  let record = read(sql);
  if (record.locked_until !== null) {
    if (now < record.locked_until) return { ok: false, retryAt: record.locked_until };
    record = { failures: 0, locked_until: null };
  }
  const failures = record.failures + 1;
  write(sql, { failures, locked_until: failures >= MAX_FAILURES ? now + LOCK_MS : null }, now);
  return { ok: true };
}

/** 成功したら、失敗の数と締め出しを消す。 */
export function resetAttempts(sql: SqlStorage): void {
  sql.exec("DELETE FROM auth_throttle");
}
