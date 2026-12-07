import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createUlidFactory } from "../domain/ulid";

export const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const newId = createUlidFactory();

export function unwrap<T>(result: { ok: true; item: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`書き込みに失敗した: ${result.error}`);
  return result.item;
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
