/** 文字と画面の大きさ（AC-12-7）。端末ごとに、ブラウザに置く（サーバーには置かない）。 */
export const DEFAULT_SCALE = 100;
export const MIN_SCALE = 80;
export const MAX_SCALE = 150;
export const SCALE_STEP = 10;

const KEY = "kakitome.scale";

/** 80%〜150% の 10% 刻みか。 */
export function isScale(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= MIN_SCALE &&
    value <= MAX_SCALE &&
    (value - MIN_SCALE) % SCALE_STEP === 0
  );
}

/** 保存した大きさを読む。読めない、おかしい値のときは 100%。 */
export function loadScale(storage: Storage): number {
  try {
    const value = Number(storage.getItem(KEY));
    return isScale(value) ? value : DEFAULT_SCALE;
  } catch {
    return DEFAULT_SCALE;
  }
}

export function saveScale(storage: Storage, scale: number): void {
  try {
    storage.setItem(KEY, String(scale));
  } catch {
    // プライベートブラウズなどで保存できなくても、画面は使える
  }
}

/** :root の font-size をパーセントで変える。styles.css はほぼ rem なので、全体がまとめて変わる。 */
export function applyScale(root: HTMLElement, scale: number): void {
  root.style.fontSize = `${scale}%`;
}

/** 開いたときに、最初の描画の前に保存した大きさを当てる。当てた大きさを返す。 */
export function applyStoredScale(storage: Storage, root: HTMLElement): number {
  const scale = loadScale(storage);
  applyScale(root, scale);
  return scale;
}
