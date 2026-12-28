import { hashToken } from "./sessions";

export const RECOVERY_CODE_COUNT = 10;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 回復コードを 1 つ作る。Crockford の Base32 で 12 文字（60 ビット）を、4 文字ずつ区切る。 */
export function newRecoveryCode(): string {
  // 256 は 32 で割り切れるので、下の 5 ビットを取れば偏らない
  const chars = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => ALPHABET[b & 31]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/** 入力の揺れ（小文字、区切りの有無）をならしてからハッシュにする。 */
export function hashRecoveryCode(input: string): Promise<string> {
  return hashToken(input.toUpperCase().replace(/[^0-9A-Z]/g, ""));
}

export async function newRecoveryCodes(): Promise<{ codes: string[]; hashes: string[] }> {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) codes.add(newRecoveryCode());
  const list = [...codes];
  return { codes: list, hashes: await Promise.all(list.map(hashRecoveryCode)) };
}

/** 回復コードをすべて入れ替える。前の回復コードは使えなくなる。 */
export function replaceRecoveryCodes(sql: SqlStorage, hashes: string[]): void {
  sql.exec("DELETE FROM recovery_codes");
  for (const hash of hashes) {
    sql.exec("INSERT INTO recovery_codes (code_hash, used_at) VALUES (?, NULL)", hash);
  }
}

/** 使っていない回復コードなら、使用済みにして true を返す。 */
export function useRecoveryCode(sql: SqlStorage, hash: string, now: number): boolean {
  const cursor = sql.exec(
    "UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL",
    now,
    hash,
  );
  return cursor.rowsWritten > 0;
}
