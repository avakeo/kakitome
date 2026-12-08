/**
 * 項目の寿命（spec.md F6、design.md 5 章）。
 * 時刻はすべてミリ秒の数で受け取り、この中では今の時刻を読まない（テストで固定するため）。
 */

export type Lifetime = "10m" | "1h" | "24h" | "once";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** 寿命の長さ。「1 回コピーしたら消える」も、コピーしないままなら 24 時間で消える（AC-6-4）。 */
const LIFETIME_MS: Record<Lifetime, number> = {
  "10m": 10 * MINUTE,
  "1h": HOUR,
  "24h": 24 * HOUR,
  once: 24 * HOUR,
};

/** 追加するときに寿命を選ばなかったら、設定の既定の寿命にする（AC-6-1）。 */
export function resolveLifetime(selected: Lifetime | undefined, fallback: Lifetime): Lifetime {
  return selected ?? fallback;
}

/** 最後に追加または書き換えた時刻から、寿命の時間だけ後（AC-6-2、AC-6-3）。 */
export function expiresAt(lifetime: Lifetime, updatedAt: number): number {
  return updatedAt + LIFETIME_MS[lifetime];
}

/** 寿命ちょうどの時刻で、消えた扱いにする。 */
export function isExpired(expiresAt: number, now: number): boolean {
  return now >= expiresAt;
}

/** 一覧に出す残り時間の目安（AC-6-5）。時間と分は切り捨てる。 */
export function remainingLabel(
  item: { lifetime: Lifetime; expiresAt: number },
  now: number,
): string {
  if (item.lifetime === "once") return "コピーで消える";

  const remaining = item.expiresAt - now;
  if (remaining >= HOUR) return `あと ${Math.floor(remaining / HOUR)} 時間`;
  if (remaining >= MINUTE) return `あと ${Math.floor(remaining / MINUTE)} 分`;
  return "まもなく消える";
}
