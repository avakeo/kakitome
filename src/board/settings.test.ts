import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, KIB, MIB, TEXT_LIMIT_RANGE } from "../domain/validation";
import { boardAt, newId, T0, unwrap } from "./test-helpers";

describe("設定（T-23）", () => {
  it("AC-12-1 何も保存していなければ、初期値（テキスト 1MB、画像 15MB、寿命 24 時間）を返す", async () => {
    const board = await boardAt("settings-default", T0);
    expect(await board.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("AC-12-1 AC-12-2 保存した設定は、あとで別の端末から開いても同じ値で返る", async () => {
    const board = await boardAt("settings-save", T0);
    const next = { textLimitBytes: 2 * MIB, imageLimitBytes: 30 * MIB, defaultLifetime: "1h" };
    expect(await board.putSettings(next)).toEqual({ ok: true, value: next });

    // 別の端末も、同じ名前の Board（1 個だけ）を使う
    const sameBoard = env.BOARD.get(env.BOARD.idFromName("settings-save"));
    expect(await sameBoard.getSettings()).toEqual(next);
  });

  it("AC-12-4 範囲外の値は保存せず、設定できる範囲を返す", async () => {
    const board = await boardAt("settings-invalid", T0);
    const result = await board.putSettings({ ...DEFAULT_SETTINGS, textLimitBytes: 5 * MIB });
    expect(result).toEqual({
      ok: false,
      errors: [{ field: "textLimitBytes", min: TEXT_LIMIT_RANGE.min, max: TEXT_LIMIT_RANGE.max }],
    });
    expect(await board.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("AC-12-1 既定の寿命を変えると、そのあと寿命を選ばずに追加した項目に使われる", async () => {
    const board = await boardAt("settings-lifetime", T0);
    await board.putSettings({ ...DEFAULT_SETTINGS, defaultLifetime: "10m" });
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    expect(added.lifetime).toBe("10m");
  });
});

describe("項目を受け付けるときの上限（T-23）", () => {
  it("AC-2-4 AC-12-3 設定の上限を超えるテキストは、追加せずに上限を返す", async () => {
    const board = await boardAt("limit-add", T0);
    await board.putSettings({ ...DEFAULT_SETTINGS, textLimitBytes: KIB });

    const ok = await board.addText({ id: newId(T0), slot: 0, body: "a".repeat(KIB) });
    expect(ok.ok).toBe(true);

    const tooLarge = await board.addText({ id: newId(T0), slot: 0, body: "a".repeat(KIB + 1) });
    expect(tooLarge).toEqual({ ok: false, error: "too-large", limitBytes: KIB });
    expect((await board.getChanges(0)).items).toHaveLength(1);
  });

  it("AC-2-3 空白だけのテキストは、画面を通さずに送られても追加しない", async () => {
    const board = await boardAt("limit-blank", T0);
    expect(await board.addText({ id: newId(T0), slot: 0, body: " \n　" })).toEqual({
      ok: false,
      error: "blank",
    });
  });

  it("AC-5-2 書き換えでも、設定の上限を超えるテキストは断る", async () => {
    const board = await boardAt("limit-update", T0);
    await board.putSettings({ ...DEFAULT_SETTINGS, textLimitBytes: KIB });
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    expect(await board.updateText({ id: added.id, body: "あ".repeat(342) })).toEqual({
      ok: false,
      error: "too-large",
      limitBytes: KIB,
    });
  });

  it("AC-12-5 上限を下げたり既定の寿命を変えたりしても、置いてある項目は消えず、寿命も変わらない", async () => {
    const board = await boardAt("limit-lower", T0);
    const big = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a".repeat(4 * KIB) }));

    await board.putSettings({ ...DEFAULT_SETTINGS, textLimitBytes: KIB, defaultLifetime: "10m" });

    const [kept] = (await board.getChanges(0)).items;
    expect(kept).toEqual(big);
  });
});
