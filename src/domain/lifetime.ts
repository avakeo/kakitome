/**
 * 項目の寿命（spec.md F6、design.md 5 章）。
 * 時刻はすべてミリ秒の数で受け取り、この中では今の時刻を読まない（テストで固定するため）。
 */

export type Lifetime = "10m" | "1h" | "24h" | "3d" | "7d" | "30d" | "forever" | "once";

/** 寿命の選択肢と、画面に出す名前（AC-6-1）。短い順に並べ、1 回コピーで消えるを最後に置く。 */
export const LIFETIME_CHOICES: readonly [Lifetime, string][] = [
  ["10m", "10 分"],
  ["1h", "1 時間"],
  ["24h", "1 日"],
  ["3d", "3 日"],
  ["7d", "1 週間"],
  ["30d", "1 か月"],
  ["forever", "無期限"],
  ["once", "1 回コピーで消える"],
];

/**
 * 無期限の項目の消える時刻。JavaScript の Date で表せる最大の時刻にする。
 * NULL にしないのは、寿命を過ぎたかの判断と並べ替えを、ほかの寿命と同じ式で書けるようにするため（design.md 5 章）。
 */
export const NEVER = 8_640_000_000_000_000;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 寿命の長さ。「1 回コピーしたら消える」も、コピーしないままなら 24 時間で消える（AC-6-4）。 */
const LIFETIME_MS: Record<Exclude<Lifetime, "forever">, number> = {
  "10m": 10 * MINUTE,
  "1h": HOUR,
  "24h": DAY,
  "3d": 3 * DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
  once: DAY,
};

/** 追加するときに寿命を選ばなかったら、設定の既定の寿命にする（AC-6-1）。 */
export function resolveLifetime(selected: Lifetime | undefined, fallback: Lifetime): Lifetime {
  return selected ?? fallback;
}

/** 最後に追加または書き換えた時刻から、寿命の時間だけ後（AC-6-2、AC-6-3）。 */
export function expiresAt(lifetime: Lifetime, updatedAt: number): number {
  if (lifetime === "forever") return NEVER;
  return updatedAt + LIFETIME_MS[lifetime];
}

/** 寿命ちょうどの時刻で、消えた扱いにする。 */
export function isExpired(expiresAt: number, now: number): boolean {
  return now >= expiresAt;
}

/**
 * 寿命のうち残っている割合（0〜1。AC-6-7）。無期限と 1 回コピーで消える項目は出さないので null。
 * 寿命の長さは、最後に追加または書き換えた時刻から消える時刻まで（AC-6-3）。
 */
export function remainingRatio(
  item: { lifetime: Lifetime; updatedAt: number; expiresAt: number },
  now: number,
): number | null {
  if (item.lifetime === "forever" || item.lifetime === "once") return null;
  const total = item.expiresAt - item.updatedAt;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, (item.expiresAt - now) / total));
}

/** 一覧に出す残り時間の目安（AC-6-5）。日、時間、分は切り捨てる。 */
export function remainingLabel(
  item: { lifetime: Lifetime; expiresAt: number },
  now: number,
): string {
  if (item.lifetime === "once") return "コピーで消える";
  if (item.lifetime === "forever") return "無期限";

  const remaining = item.expiresAt - now;
  if (remaining >= DAY) return `あと ${Math.floor(remaining / DAY)} 日`;
  if (remaining >= HOUR) return `あと ${Math.floor(remaining / HOUR)} 時間`;
  if (remaining >= MINUTE) return `あと ${Math.floor(remaining / MINUTE)} 分`;
  return "まもなく消える";
}
