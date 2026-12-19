import type { AuthenticatorTransport, WebAuthnCredential } from "@simplewebauthn/server";

export type NewCredential = WebAuthnCredential & { label: string };

export function insertCredential(sql: SqlStorage, credential: NewCredential, now: number): void {
  sql.exec(
    `INSERT INTO credentials (id, public_key, counter, transports, label, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    credential.id,
    credential.publicKey,
    credential.counter,
    JSON.stringify(credential.transports ?? []),
    credential.label,
    now,
  );
}

type CredentialRecord = {
  id: string;
  public_key: ArrayBuffer;
  counter: number;
  transports: string | null;
};

export function findCredential(sql: SqlStorage, id: string): WebAuthnCredential | null {
  const record = sql
    .exec<CredentialRecord>(
      "SELECT id, public_key, counter, transports FROM credentials WHERE id = ?",
      id,
    )
    .toArray()[0];
  if (!record) return null;
  return {
    id: record.id,
    publicKey: new Uint8Array(record.public_key),
    counter: record.counter,
    transports: JSON.parse(record.transports ?? "[]") as AuthenticatorTransport[],
  };
}

/** パスキーの登録し直し：パスキー、セッション、回復コード、チャレンジを消す。項目は残す（AC-8-7）。 */
export function resetAuth(sql: SqlStorage): void {
  for (const table of [
    "credentials",
    "sessions",
    "recovery_codes",
    "challenges",
    "app_codes",
    "used_refresh_tokens",
    "ws_tickets",
    "send_keys",
  ]) {
    sql.exec(`DELETE FROM ${table}`);
  }
}

/** パスキーの利用者 ID。1 人だけで使うので、最初に作ったものを使い続ける。 */
export function webauthnUserId(sql: SqlStorage): string {
  const row = sql
    .exec<{ value: string }>("SELECT value FROM meta WHERE key = 'webauthn_user_id'")
    .toArray()[0];
  if (row) return row.value;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const value = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  sql.exec("INSERT INTO meta (key, value) VALUES ('webauthn_user_id', ?)", value);
  return value;
}

/** 端末の名前。空なら「端末」にし、長すぎるものは切る。 */
export function normalizeLabel(label: unknown): string {
  const text = typeof label === "string" ? label.trim().slice(0, 64) : "";
  return text === "" ? "端末" : text;
}

export function touchCredential(sql: SqlStorage, id: string, counter: number, now: number): void {
  sql.exec("UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?", counter, now, id);
}

export type PasskeyView = {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
};

export function listCredentials(sql: SqlStorage): PasskeyView[] {
  return sql
    .exec<{ id: string; label: string; created_at: number; last_used_at: number | null }>(
      "SELECT id, label, created_at, last_used_at FROM credentials ORDER BY created_at, rowid",
    )
    .toArray()
    .map((row) => ({
      id: row.id,
      label: row.label,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    }));
}

/** 登録の excludeCredentials に入れる、登録済みのパスキー。 */
export function credentialDescriptors(
  sql: SqlStorage,
): { id: string; transports: AuthenticatorTransport[] }[] {
  return sql
    .exec<{ id: string; transports: string | null }>("SELECT id, transports FROM credentials")
    .toArray()
    .map((row) => ({
      id: row.id,
      transports: JSON.parse(row.transports ?? "[]") as AuthenticatorTransport[],
    }));
}

export type DeletePasskeyError = "not-found" | "last-passkey";

/** パスキーを消す。最後の 1 つは消さない（AC-8-9）。 */
export function deleteCredential(sql: SqlStorage, id: string): DeletePasskeyError | null {
  if (!findCredential(sql, id)) return "not-found";
  const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM credentials").one().n;
  if (count <= 1) return "last-passkey";
  sql.exec("DELETE FROM credentials WHERE id = ?", id);
  return null;
}
