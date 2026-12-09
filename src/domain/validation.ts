/**
 * 入力の検証（spec.md AC-2-3、AC-2-4、AC-12-4）。
 * 画面とサーバーの両方で同じ関数を使う。サーバーの判断が最終で、画面の判断は早く知らせるためのもの。
 */
import { LIFETIME_CHOICES, type Lifetime } from "./lifetime";

export const KIB = 1024;
export const MIB = 1024 * KIB;

/** テキストの上限として設定できる範囲。最大値の理由は design.md 1 章（SQLite の 1 行 8MB と E2EE の分）。 */
export const TEXT_LIMIT_RANGE = { min: KIB, max: 4 * MIB } as const;
/** 画像の上限として設定できる範囲。最大値の理由は design.md 1 章（Worker が受け取れる 100MB）。 */
export const IMAGE_LIMIT_RANGE = { min: MIB, max: 90 * MIB } as const;

const LIFETIMES: readonly Lifetime[] = LIFETIME_CHOICES.map(([value]) => value);

export type Settings = {
  textLimitBytes: number;
  imageLimitBytes: number;
  defaultLifetime: Lifetime;
};

export const DEFAULT_SETTINGS: Settings = {
  textLimitBytes: MIB,
  imageLimitBytes: 15 * MIB,
  defaultLifetime: "24h",
};

export type SettingsError = { field: keyof Settings; min?: number; max?: number };

export type TextValidation =
  | { ok: true }
  | { ok: false; reason: "blank" }
  | { ok: false; reason: "too-large"; limitBytes: number };

const encoder = new TextEncoder();

/** 保存するときの大きさ（UTF-8 のバイト数）。 */
export function textByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** 空白と改行だけか（全角の空白を含む）。 */
export function isBlank(text: string): boolean {
  return text.trim() === "";
}

export function validateText(text: string, limitBytes: number): TextValidation {
  if (isBlank(text)) return { ok: false, reason: "blank" };
  if (textByteLength(text) > limitBytes) return { ok: false, reason: "too-large", limitBytes };
  return { ok: true };
}

function isIntegerInRange(value: unknown, range: { min: number; max: number }): value is number {
  return (
    Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max
  );
}

export function isLifetime(value: unknown): value is Lifetime {
  return LIFETIMES.includes(value as Lifetime);
}

/** 外から来た設定の値を確かめる。間違いがあれば、すべての欄と設定できる範囲を返す。 */
export function validateSettings(
  input: unknown,
): { ok: true; value: Settings } | { ok: false; errors: SettingsError[] } {
  const source = (typeof input === "object" && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const { textLimitBytes, imageLimitBytes, defaultLifetime } = source;
  const textOk = isIntegerInRange(textLimitBytes, TEXT_LIMIT_RANGE);
  const imageOk = isIntegerInRange(imageLimitBytes, IMAGE_LIMIT_RANGE);
  const lifetimeOk = isLifetime(defaultLifetime);

  if (textOk && imageOk && lifetimeOk) {
    return { ok: true, value: { textLimitBytes, imageLimitBytes, defaultLifetime } };
  }

  const errors: SettingsError[] = [];
  if (!textOk) errors.push({ field: "textLimitBytes", ...TEXT_LIMIT_RANGE });
  if (!imageOk) errors.push({ field: "imageLimitBytes", ...IMAGE_LIMIT_RANGE });
  if (!lifetimeOk) errors.push({ field: "defaultLifetime" });
  return { ok: false, errors };
}
