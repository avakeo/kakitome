import { describe, expect, it } from "vitest";
import { boardAt, HOUR, newId, T0, unwrap } from "./test-helpers";

const MIB = 1024 * 1024;

describe("画像の項目（T-41）", () => {
  it("AC-3-5 画像の項目を足すと、形式と大きさを持った項目が変更の一覧に出る", async () => {
    const board = await boardAt("image-add", T0);
    const id = newId(T0);
    const added = unwrap(await board.addImage({ id, slot: 2, mime: "image/png", bytes: 1234 }));

    expect(added).toMatchObject({
      id,
      slot: 2,
      kind: "image",
      body: null,
      imageMime: "image/png",
      imageBytes: 1234,
      lifetime: "24h",
      expiresAt: T0 + 24 * HOUR,
    });
    expect((await board.getChanges(0)).items).toEqual([added]);
  });

  it("AC-12-3 設定の画像の上限を超える大きさは断り、上限の大きさを返す", async () => {
    const board = await boardAt("image-limit", T0);
    expect(
      await board.addImage({ id: newId(T0), slot: 0, mime: "image/png", bytes: 15 * MIB + 1 }),
    ).toEqual({ ok: false, error: "too-large", limitBytes: 15 * MIB });
    unwrap(await board.addImage({ id: newId(T0), slot: 0, mime: "image/png", bytes: 15 * MIB }));
  });

  it("ULID の形でない id、0〜6 の外のスロット、対応していない形式は断る", async () => {
    const board = await boardAt("image-invalid", T0);
    expect(await board.addImage({ id: "x", slot: 0, mime: "image/png", bytes: 1 })).toEqual({
      ok: false,
      error: "invalid-id",
    });
    expect(await board.addImage({ id: newId(T0), slot: 7, mime: "image/png", bytes: 1 })).toEqual({
      ok: false,
      error: "invalid-slot",
    });
    expect(
      await board.addImage({ id: newId(T0), slot: 0, mime: "image/svg+xml", bytes: 1 }),
    ).toEqual({ ok: false, error: "unsupported-image" });
  });

  it("同じ id で 2 回送っても、項目は 1 つ", async () => {
    const board = await boardAt("image-idempotent", T0);
    const id = newId(T0);
    const first = unwrap(await board.addImage({ id, slot: 0, mime: "image/gif", bytes: 10 }));
    const second = unwrap(await board.addImage({ id, slot: 0, mime: "image/gif", bytes: 10 }));
    expect(second).toEqual(first);
  });

  it("画像の項目は、テキストとして書き換えられない", async () => {
    const board = await boardAt("image-not-text", T0);
    const id = newId(T0);
    unwrap(await board.addImage({ id, slot: 0, mime: "image/webp", bytes: 10 }));
    expect(await board.updateText({ id, body: "a" })).toEqual({ ok: false, error: "not-text" });
  });
});
