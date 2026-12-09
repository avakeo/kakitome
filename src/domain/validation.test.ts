import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  IMAGE_LIMIT_RANGE,
  isBlank,
  MIB,
  TEXT_LIMIT_RANGE,
  textByteLength,
  validateSettings,
  validateText,
} from "./validation";

describe("テキストの大きさ", () => {
  it("UTF-8 のバイト数で数える（日本語は 1 文字 3 バイト、絵文字は 4 バイト）", () => {
    expect(textByteLength("abc")).toBe(3);
    expect(textByteLength("あ")).toBe(3);
    expect(textByteLength("😀")).toBe(4);
  });
});

describe("空白だけの判定（AC-2-3）", () => {
  it("AC-2-3 空、空白、改行、タブ、全角の空白だけなら、空白だけとみなす", () => {
    expect(isBlank("")).toBe(true);
    expect(isBlank("  \n\t\r\n")).toBe(true);
    expect(isBlank("　　")).toBe(true);
  });

  it("AC-2-3 1 文字でも空白以外があれば、空白だけではない", () => {
    expect(isBlank("  a  ")).toBe(false);
    expect(isBlank("\n。\n")).toBe(false);
  });
});

describe("テキストの検証（AC-2-3、AC-2-4）", () => {
  it("AC-2-3 空白だけのテキストは断る", () => {
    expect(validateText(" \n ", 1024)).toEqual({ ok: false, reason: "blank" });
  });

  it("AC-2-4 上限ちょうどのバイト数は受け付ける", () => {
    expect(validateText("あ".repeat(10), 30)).toEqual({ ok: true });
  });

  it("AC-2-4 上限を 1 バイトでも超えたら断り、上限の大きさを返す", () => {
    expect(validateText(`${"あ".repeat(10)}a`, 30)).toEqual({
      ok: false,
      reason: "too-large",
      limitBytes: 30,
    });
  });
});

describe("設定の検証（AC-12-4）", () => {
  it("AC-12-4 初期値は、テキスト 1MB、画像 15MB、寿命 1 日で、範囲に収まっている", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      textLimitBytes: MIB,
      imageLimitBytes: 15 * MIB,
      defaultLifetime: "24h",
    });
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual({ ok: true, value: DEFAULT_SETTINGS });
  });

  it("AC-12-4 最大値はテキスト 4MB、画像 90MB。ちょうどは受け付け、1 バイト超えると断る", () => {
    expect(TEXT_LIMIT_RANGE.max).toBe(4 * MIB);
    expect(IMAGE_LIMIT_RANGE.max).toBe(90 * MIB);

    const atMax = { ...DEFAULT_SETTINGS, textLimitBytes: 4 * MIB, imageLimitBytes: 90 * MIB };
    expect(validateSettings(atMax).ok).toBe(true);

    const overText = { ...DEFAULT_SETTINGS, textLimitBytes: 4 * MIB + 1 };
    expect(validateSettings(overText)).toEqual({
      ok: false,
      errors: [{ field: "textLimitBytes", min: TEXT_LIMIT_RANGE.min, max: TEXT_LIMIT_RANGE.max }],
    });
  });

  it("AC-12-4 最小値より小さい値は断り、設定できる範囲を返す", () => {
    const underImage = { ...DEFAULT_SETTINGS, imageLimitBytes: IMAGE_LIMIT_RANGE.min - 1 };
    expect(validateSettings(underImage)).toEqual({
      ok: false,
      errors: [
        { field: "imageLimitBytes", min: IMAGE_LIMIT_RANGE.min, max: IMAGE_LIMIT_RANGE.max },
      ],
    });
  });

  it("AC-12-4 数字でない値、小数、足りない欄は断る", () => {
    for (const bad of ["1024", 1024.5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      const result = validateSettings({ ...DEFAULT_SETTINGS, textLimitBytes: bad });
      expect(result.ok, String(bad)).toBe(false);
    }
    expect(validateSettings({}).ok).toBe(false);
    expect(validateSettings(null).ok).toBe(false);
  });

  it("AC-12-4 既定の寿命は AC-6-1 の寿命のどれかだけを受け付ける", () => {
    for (const lifetime of ["10m", "1h", "24h", "3d", "7d", "30d", "forever", "once"]) {
      expect(validateSettings({ ...DEFAULT_SETTINGS, defaultLifetime: lifetime }).ok).toBe(true);
    }
    const bad = validateSettings({ ...DEFAULT_SETTINGS, defaultLifetime: "2w" });
    expect(bad).toEqual({ ok: false, errors: [{ field: "defaultLifetime" }] });
  });

  it("AC-12-4 間違いが複数あれば、すべての欄を返す", () => {
    const result = validateSettings({
      textLimitBytes: 0,
      imageLimitBytes: 0,
      defaultLifetime: "x",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.field)).toEqual([
        "textLimitBytes",
        "imageLimitBytes",
        "defaultLifetime",
      ]);
    }
  });
});
