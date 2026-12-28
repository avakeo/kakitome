import { ulid } from "../domain/ulid";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LAST_USED_INTERVAL_MS = 60 * 1000;
export const REAUTH_WINDOW_MS = 5 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type SessionKind = "browser" | "app";

export type SessionView = {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
  reauthAt: number | null;
};

type SessionRecord = {
  id: string;
  label: string;
  created_at: number;
  last_used_at: number;
  expires_at: number;
  reauth_at: number | null;
  revoked_at: number | null;
  kind: SessionKind;
  refresh_token_hash: string | null;
  access_expires_at: number | null;
};

function toView(record: SessionRecord): SessionView {
  return {
    id: record.id,
    label: record.label,
    createdAt: record.created_at,
    lastUsedAt: record.last_used_at,
    expiresAt: record.expires_at,
    reauthAt: record.reauth_at,
  };
}

/** 32 バイトの乱数を base64url（43 文字）にしたトークンを作る。 */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function isTokenShape(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** セッションを作る。期限はログインから 30 日で、あとから延ばさない（AC-8-4）。 */
export function insertSession(
  sql: SqlStorage,
  input: {
    tokenHash: string;
    label: string;
    reauthAt?: number | null;
    kind?: SessionKind;
    refreshTokenHash?: string | null;
    accessExpiresAt?: number | null;
  },
  now: number,
): SessionView {
  const record: SessionRecord = {
    id: ulid(now),
    label: input.label,
    created_at: now,
    last_used_at: now,
    expires_at: now + SESSION_TTL_MS,
    reauth_at: input.reauthAt ?? null,
    revoked_at: null,
    kind: input.kind ?? "browser",
    refresh_token_hash: input.refreshTokenHash ?? null,
    access_expires_at: input.accessExpiresAt ?? null,
  };
  sql.exec(
    `INSERT INTO sessions (id, token_hash, label, created_at, last_used_at, expires_at, reauth_at,
       kind, refresh_token_hash, access_expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    record.id,
    input.tokenHash,
    record.label,
    record.created_at,
    record.last_used_at,
    record.expires_at,
    record.reauth_at,
    record.kind,
    record.refresh_token_hash,
    record.access_expires_at,
  );
  return toView(record);
}

/** 有効なセッションを探す。最後に使った時刻は 1 分に 1 回だけ更新する。 */
export function findActiveSession(
  sql: SqlStorage,
  tokenHash: string,
  now: number,
  kind?: SessionKind,
): SessionView | null {
  const record = sql
    .exec<SessionRecord>("SELECT * FROM sessions WHERE token_hash = ?", tokenHash)
    .toArray()[0];
  if (!record || record.revoked_at !== null || now >= record.expires_at) return null;
  // トークンの届き方と、セッションの種類が合わなければ通さない（Worker は必ず渡す）
  if (kind !== undefined && record.kind !== kind) return null;
  // アプリのアクセストークンは 15 分で切れる（AC-14-9 のリフレッシュで作り直す）
  if (record.access_expires_at !== null && now >= record.access_expires_at) return null;
  if (now - record.last_used_at >= LAST_USED_INTERVAL_MS) {
    sql.exec("UPDATE sessions SET last_used_at = ? WHERE id = ?", now, record.id);
    record.last_used_at = now;
  }
  return toView(record);
}

export function revokeSession(sql: SqlStorage, id: string, now: number): boolean {
  const cursor = sql.exec(
    "UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    now,
    id,
  );
  return cursor.rowsWritten > 0;
}

/** 有効なセッションが、直近 5 分以内にパスキーか回復コードで確かめ直したものか。 */
export function hasFreshReauth(sql: SqlStorage, id: string, now: number): boolean {
  const record = sql.exec<SessionRecord>("SELECT * FROM sessions WHERE id = ?", id).toArray()[0];
  if (!record || record.revoked_at !== null || now >= record.expires_at) return false;
  return record.reauth_at !== null && now - record.reauth_at < REAUTH_WINDOW_MS;
}

/** パスキーで確かめ直した時刻を記録する。 */
export function markReauth(sql: SqlStorage, id: string, now: number): boolean {
  const cursor = sql.exec(
    "UPDATE sessions SET reauth_at = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?",
    now,
    id,
    now,
  );
  return cursor.rowsWritten > 0;
}

export type SessionListItem = {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number;
  current: boolean;
};

/** 有効なセッションの一覧。無効にしたもの、期限が切れたものは出さない（AC-13-1、AC-13-4）。 */
export function listActiveSessions(
  sql: SqlStorage,
  currentId: string,
  now: number,
): SessionListItem[] {
  return sql
    .exec<SessionRecord>(
      "SELECT * FROM sessions WHERE revoked_at IS NULL AND expires_at > ? ORDER BY created_at, id",
      now,
    )
    .toArray()
    .map((record) => ({
      id: record.id,
      label: record.label,
      createdAt: record.created_at,
      lastUsedAt: record.last_used_at,
      current: record.id === currentId,
    }));
}

export function isActiveSession(sql: SqlStorage, id: string, now: number): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM sessions WHERE id = ? AND revoked_at IS NULL AND expires_at > ?",
        id,
        now,
      )
      .toArray().length > 0
  );
}

/** 有効なアプリのセッションか（確かめ直しの戻り先に使う。T-93）。 */
export function isActiveAppSession(sql: SqlStorage, id: string, now: number): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM sessions WHERE id = ? AND kind = 'app' AND revoked_at IS NULL AND expires_at > ?",
        id,
        now,
      )
      .toArray().length > 0
  );
}

/** id で有効なセッションを探す（WebSocket の接続を受けるときに使う）。 */
export function findActiveSessionById(
  sql: SqlStorage,
  id: string,
  now: number,
): SessionView | null {
  const record = sql.exec<SessionRecord>("SELECT * FROM sessions WHERE id = ?", id).toArray()[0];
  if (!record || record.revoked_at !== null || now >= record.expires_at) return null;
  return toView(record);
}

/**
 * リフレッシュトークンで、アプリのセッションを探す（AC-14-9）。
 * アクセストークンが切れていても、セッションが生きていれば見つかる。
 */
export function findAppSessionByRefresh(
  sql: SqlStorage,
  refreshTokenHash: string,
  now: number,
): SessionView | null {
  const record = sql
    .exec<SessionRecord>(
      "SELECT * FROM sessions WHERE kind = 'app' AND refresh_token_hash = ?",
      refreshTokenHash,
    )
    .toArray()[0];
  if (!record || record.revoked_at !== null || now >= record.expires_at) return null;
  return toView(record);
}

/** 使い終わったリフレッシュトークンなら、そのセッションの ID を返す（使い回しの検出）。 */
export function findUsedRefreshToken(sql: SqlStorage, tokenHash: string): string | null {
  return (
    sql
      .exec<{ session_id: string }>(
        "SELECT session_id FROM used_refresh_tokens WHERE token_hash = ?",
        tokenHash,
      )
      .toArray()[0]?.session_id ?? null
  );
}

/** アクセストークンとリフレッシュトークンを替える。セッションの期限は延ばさない（AC-8-4）。 */
export function rotateAppTokens(
  sql: SqlStorage,
  input: {
    sessionId: string;
    oldRefreshTokenHash: string;
    tokenHash: string;
    refreshTokenHash: string;
    accessExpiresAt: number;
  },
  now: number,
): boolean {
  sql.exec("DELETE FROM used_refresh_tokens WHERE used_at <= ?", now - SESSION_TTL_MS);
  sql.exec(
    "INSERT INTO used_refresh_tokens (token_hash, session_id, used_at) VALUES (?, ?, ?)",
    input.oldRefreshTokenHash,
    input.sessionId,
    now,
  );
  const cursor = sql.exec(
    `UPDATE sessions SET token_hash = ?, refresh_token_hash = ?, access_expires_at = ?,
       last_used_at = ?
     WHERE id = ? AND revoked_at IS NULL AND expires_at > ?`,
    input.tokenHash,
    input.refreshTokenHash,
    input.accessExpiresAt,
    now,
    input.sessionId,
    now,
  );
  return cursor.rowsWritten > 0;
}
