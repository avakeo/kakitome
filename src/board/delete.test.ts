import { describe, expect, it } from "vitest";
import { boardAt, newId, setNow, T0, unwrap } from "./test-helpers";

describe("削除と元に戻す（T-22）", () => {
  it("AC-5-4 消すと、変更の一覧で消えた id として届き、番号が進む", async () => {
    const board = await boardAt("delete-1", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));

    expect(await board.deleteItem(added.id)).toEqual({ ok: true, seq: added.seq + 1 });

    const changes = await board.getChanges(added.seq);
    expect(changes.items).toEqual([]);
    expect(changes.deleted).toEqual([added.id]);
    expect((await board.getChanges(0)).items).toEqual([]);
  });

  it("AC-5-4 消してから 10 秒以内なら元に戻せ、同じ中身で一覧に戻る", async () => {
    const board = await boardAt("restore-ok", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 3, body: "戻す" }));
    await board.deleteItem(added.id);

    await setNow(board, T0 + 9_999);
    const restored = unwrap(await board.restoreItem(added.id));
    expect(restored).toMatchObject({ id: added.id, slot: 3, body: "戻す" });
    expect(restored.seq).toBe(added.seq + 2);

    const changes = await board.getChanges(added.seq + 1);
    expect(changes.items).toEqual([restored]);
  });

  it("AC-5-4 消してから 10 秒たったら、元に戻せない", async () => {
    const board = await boardAt("restore-late", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    await board.deleteItem(added.id);

    await setNow(board, T0 + 10_000);
    expect(await board.restoreItem(added.id)).toEqual({ ok: false, error: "restore-expired" });
    expect((await board.getChanges(0)).items).toEqual([]);
  });

  it("ない項目、消した項目、寿命を過ぎた項目は消せない", async () => {
    const board = await boardAt("delete-missing", T0);
    expect(await board.deleteItem(newId(T0))).toEqual({ ok: false, error: "not-found" });

    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    await board.deleteItem(added.id);
    expect(await board.deleteItem(added.id)).toEqual({ ok: false, error: "not-found" });

    const short = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "b", lifetime: "10m" }),
    );
    await setNow(board, T0 + 10 * 60 * 1000);
    expect(await board.deleteItem(short.id)).toEqual({ ok: false, error: "not-found" });
  });

  it("消していない項目は、元に戻すものがない", async () => {
    const board = await boardAt("restore-alive", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    expect(await board.restoreItem(added.id)).toEqual({ ok: false, error: "not-found" });
    expect(await board.restoreItem(newId(T0))).toEqual({ ok: false, error: "not-found" });
  });

  it("消したあとに寿命を過ぎた項目は、10 秒以内でも元に戻せない", async () => {
    const board = await boardAt("restore-expired-item", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "10m" }),
    );
    await setNow(board, T0 + 10 * 60 * 1000 - 1_000);
    await board.deleteItem(added.id);
    await setNow(board, T0 + 10 * 60 * 1000);
    expect(await board.restoreItem(added.id)).toEqual({ ok: false, error: "not-found" });
  });
});
