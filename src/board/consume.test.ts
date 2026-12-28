import { describe, expect, it } from "vitest";
import { boardAt, HOUR, newId, setNow, T0, unwrap } from "./test-helpers";

describe("1 回コピーしたら消える項目（T-25）", () => {
  it("AC-6-4 1回コピーで消える項目は、コピーしたら全端末から消える", async () => {
    const board = await boardAt("consume-once", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "一度だけ", lifetime: "once" }),
    );

    expect(await board.consumeItem(added.id)).toEqual({
      ok: true,
      consumed: true,
      seq: added.seq + 1,
    });

    const changes = await board.getChanges(added.seq);
    expect(changes.items).toEqual([]);
    expect(changes.deleted).toEqual([added.id]);
  });

  it("AC-6-4 コピーで消えた項目は、元に戻せない", async () => {
    const board = await boardAt("consume-no-restore", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "一度だけ", lifetime: "once" }),
    );
    await board.consumeItem(added.id);

    expect(await board.restoreItem(added.id)).toEqual({ ok: false, error: "not-found" });
  });

  it("AC-6-4 コピーしないままでも、24 時間たつと消える", async () => {
    const board = await boardAt("consume-timeout", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "一度だけ", lifetime: "once" }),
    );
    expect(added.expiresAt).toBe(T0 + 24 * HOUR);

    await setNow(board, T0 + 24 * HOUR);
    expect((await board.getChanges(0)).items).toEqual([]);
  });

  it("AC-6-4 ほかの寿命の項目では、コピーしても何も起きない", async () => {
    const board = await boardAt("consume-other", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "残る" }));

    expect(await board.consumeItem(added.id)).toEqual({ ok: true, consumed: false });

    const changes = await board.getChanges(0);
    expect(changes.items).toEqual([added]);
    expect(changes.seq).toBe(added.seq);
  });

  it("ない項目、消した項目は not-found を返す", async () => {
    const board = await boardAt("consume-missing", T0);
    expect(await board.consumeItem(newId(T0))).toEqual({ ok: false, error: "not-found" });

    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "once" }),
    );
    await board.deleteItem(added.id);
    expect(await board.consumeItem(added.id)).toEqual({ ok: false, error: "not-found" });
  });
});
