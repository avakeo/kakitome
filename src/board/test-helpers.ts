import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createUlidFactory } from "../domain/ulid";

// アラームは実際の時計で動くので、テストの時刻は未来にする（過去の時刻のアラームはすぐ動く）
export const T0 = Date.UTC(2030, 0, 7, 12, 0, 0);
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const newId = createUlidFactory();

export function unwrap<T>(result: { ok: true; item: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`書き込みに失敗した: ${result.error}`);
  return result.item;
}

/** 結果が ok なら、その結果を返す。失敗ならテストを止める。 */
export function expectOk<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`失敗した: ${(result as { error?: string }).error}`);
  return result as Extract<T, { ok: true }>;
}

/** 名前ごとに別の Board を作り、今の時刻を固定する。 */
export async function boardAt(name: string, now: number) {
  const stub = env.BOARD.get(env.BOARD.idFromName(name));
  await setNow(stub, now);
  return stub;
}

export async function setNow(stub: DurableObjectStub<import("./Board").Board>, now: number) {
  await runInDurableObject(stub, (instance) => {
    instance.now = () => now;
  });
}

export const ORIGIN = "http://localhost:5173";

/** テストの設定トークン。設定トークンは 32 文字以上でないと使えない。 */
export function setupTokenFor(name: string): string {
  return `${name}-setup-token-0123456789abcdefghij`;
}
export const SETUP_TOKEN = setupTokenFor("test");

/** 設定トークンを差し替える（サーバーに新しい設定トークンを入れたのと同じ）。 */
export async function setSetupToken(
  stub: DurableObjectStub<import("./Board").Board>,
  token: string | undefined,
) {
  await runInDurableObject(stub, (instance) => {
    instance.setupToken = () => token;
  });
}

export function countRows(stub: DurableObjectStub<import("./Board").Board>, table: string) {
  return runInDurableObject(
    stub,
    (_, state) =>
      state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n,
  );
}
