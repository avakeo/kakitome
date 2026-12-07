import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { boardAt, HOUR, newId, setNow, T0, unwrap } from "./test-helpers";

describe("テキストの書き換え（T-21）", () => {
  it("AC-5-1 書き換えると、内容が新しい文字に変わり、番号が進む", async () => {
    const board = await boardAt("update-1", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "前" }));

    const updated = unwrap(await board.updateText({ id: added.id, body: "後" }));
    expect(updated.body).toBe("後");
    expect(updated.seq).toBe(added.seq + 1);

    const changes = await board.getChanges(added.seq);
    expect(changes.items).toEqual([updated]);
  });

  it("AC-6-3 書き換えた時刻から、寿命の長さに戻る", async () => {
    const board = await boardAt("update-lifetime", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));

    const editedAt = T0 + 5 * HOUR;
    await setNow(board, editedAt);
    const updated = unwrap(await board.updateText({ id: added.id, body: "b" }));

    expect(updated.updatedAt).toBe(editedAt);
    expect(updated.expiresAt).toBe(editedAt + 24 * HOUR);
    expect(updated.createdAt).toBe(T0);
  });

  it("AC-5-5 2 台から続けて書き換えたとき、あとから届いた書き換えが残る", async () => {
    const board = await boardAt("update-lww", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "元" }));

    const [fromA, fromB] = await Promise.all([
      board.updateText({ id: added.id, body: "端末A" }),
      board.updateText({ id: added.id, body: "端末B" }),
    ]);
    const later = unwrap(fromA).seq > unwrap(fromB).seq ? unwrap(fromA) : unwrap(fromB);

    const [current] = (await board.getChanges(0)).items;
    expect(current?.body).toBe(later.body);
    expect(current?.seq).toBe(added.seq + 2);
  });

  it("AC-5-2 空、または空白だけには書き換えられない", async () => {
    const board = await boardAt("update-blank", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));

    for (const body of ["", "  \n "]) {
      expect(await board.updateText({ id: added.id, body })).toEqual({ ok: false, error: "blank" });
    }
    expect((await board.getChanges(0)).items[0]?.body).toBe("a");
  });

  it("AC-5-3 画像の項目は書き換えられない", async () => {
    const board = await boardAt("update-image", T0);
    const id = newId(T0);
    await runInDurableObject(board, (_instance, state) => {
      state.storage.sql.exec(
        `INSERT INTO items (id, slot, kind, body, image_mime, image_bytes, lifetime, expires_at,
           created_at, updated_at, seq) VALUES (?, 0, 'image', NULL, 'image/png', 10, '24h', ?, ?, ?, 1)`,
        id,
        T0 + 24 * HOUR,
        T0,
        T0,
      );
    });

    expect(await board.updateText({ id, body: "x" })).toEqual({ ok: false, error: "not-text" });
  });

  it("ない項目と、寿命を過ぎた項目は書き換えられない", async () => {
    const board = await boardAt("update-missing", T0);
    expect(await board.updateText({ id: newId(T0), body: "x" })).toEqual({
      ok: false,
      error: "not-found",
    });

    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "10m" }),
    );
    await setNow(board, T0 + 10 * 60 * 1000);
    expect(await board.updateText({ id: added.id, body: "b" })).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});
