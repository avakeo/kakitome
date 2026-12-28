import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { boardAt, HOUR, MINUTE, newId, setNow, T0, unwrap } from "./test-helpers";

type Stub = Awaited<ReturnType<typeof boardAt>>;

async function alarmAt(board: Stub): Promise<number | null> {
  return runInDurableObject(board, (_instance, state) => state.storage.getAlarm());
}

async function rawRow(board: Stub, id: string) {
  return runInDurableObject(board, (_instance, state) => {
    return state.storage.sql
      .exec<{ body: string | null; deleted_at: number | null }>(
        "SELECT body, deleted_at FROM items WHERE id = ?",
        id,
      )
      .toArray()[0];
  });
}

describe("アラームによる片付け（T-24）", () => {
  it("AC-6-2 追加すると、アラームが一番早く寿命が来る時刻に入る", async () => {
    const board = await boardAt("sweep-schedule", T0);
    await board.addText({ id: newId(T0), slot: 0, body: "a" });
    await board.addText({ id: newId(T0), slot: 0, body: "b", lifetime: "10m" });
    expect(await alarmAt(board)).toBe(T0 + 10 * MINUTE);
  });

  it("AC-6-2 AC-6-6 寿命が来たら、中身を消して墓石にし、変更の一覧で消えた id として届ける", async () => {
    const board = await boardAt("sweep-expire", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "秘密", lifetime: "10m" }),
    );

    await setNow(board, T0 + 10 * MINUTE);
    expect(await runDurableObjectAlarm(board)).toBe(true);

    expect(await rawRow(board, added.id)).toEqual({ body: null, deleted_at: T0 + 10 * MINUTE });
    const changes = await board.getChanges(added.seq);
    expect(changes.deleted).toEqual([added.id]);
    expect(changes.seq).toBe(added.seq + 1);
  });

  it("AC-6-6 アラームが遅れて動いても、たまった分を全部片付ける", async () => {
    const board = await boardAt("sweep-late", T0);
    const a = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "10m" }));
    const b = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "b", lifetime: "1h" }));
    const c = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "c" }));

    await setNow(board, T0 + 2 * HOUR);
    await runDurableObjectAlarm(board);

    expect((await rawRow(board, a.id))?.body).toBeNull();
    expect((await rawRow(board, b.id))?.body).toBeNull();
    expect((await rawRow(board, c.id))?.body).toBe("c");
    expect(await alarmAt(board)).toBe(c.expiresAt);
  });

  it("消した項目は、元に戻せる 10 秒が過ぎたら中身を消す", async () => {
    const board = await boardAt("sweep-tombstone-body", T0);
    const added = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    await board.deleteItem(added.id);
    expect(await alarmAt(board)).toBe(T0 + 10_000);

    await setNow(board, T0 + 10_000);
    await runDurableObjectAlarm(board);
    expect(await rawRow(board, added.id)).toEqual({ body: null, deleted_at: T0 });
  });

  it("AC-7-6 墓石は 25 時間後に消し、それより前の番号から聞かれたら reset を返す", async () => {
    const board = await boardAt("sweep-tombstone-row", T0);
    const keep = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "残る" }));
    const gone = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "消す" }));
    await board.deleteItem(gone.id);
    const afterDelete = (await board.getChanges(0)).seq;

    // 残る項目の寿命より前に、墓石だけが消える時刻にする
    await setNow(board, T0 + 23 * HOUR);
    await board.updateText({ id: keep.id, body: "残る" });
    await setNow(board, T0 + 25 * HOUR);
    await runDurableObjectAlarm(board);

    expect(await rawRow(board, gone.id)).toBeUndefined();
    const fromOld = await board.getChanges(afterDelete - 1);
    expect(fromOld.reset).toBe(true);
    expect(fromOld.items.map((item) => item.id)).toEqual([keep.id]);
    const fromCurrent = await board.getChanges(afterDelete);
    expect(fromCurrent.reset).toBe(false);
  });

  it("片付けるものがなくなったら、アラームを消す", async () => {
    const board = await boardAt("sweep-empty", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "10m" }),
    );
    await board.deleteItem(added.id);
    expect(await alarmAt(board)).not.toBeNull();

    await setNow(board, T0 + 26 * HOUR);
    await runDurableObjectAlarm(board);
    expect(await alarmAt(board)).toBeNull();
  });

  it("AC-6-2 無期限の項目は、アラームの時刻に数えず、片付けでも消さない", async () => {
    const board = await boardAt("sweep-forever", T0);
    const kept = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "ずっと", lifetime: "forever" }),
    );
    expect(await alarmAt(board)).toBeNull();

    await board.addText({ id: newId(T0), slot: 0, body: "すぐ", lifetime: "10m" });
    expect(await alarmAt(board)).toBe(T0 + 10 * MINUTE);
    await setNow(board, T0 + 365 * 24 * HOUR);
    await runDurableObjectAlarm(board);
    expect(await rawRow(board, kept.id)).toEqual({ body: "ずっと", deleted_at: null });
  });

  it("AC-6-1 3 日、1 週間、1 か月の項目も置ける", async () => {
    const board = await boardAt("sweep-days", T0);
    for (const lifetime of ["3d", "7d", "30d"] as const) {
      const added = unwrap(
        await board.addText({ id: newId(T0), slot: 0, body: lifetime, lifetime }),
      );
      expect(added.lifetime).toBe(lifetime);
    }
    expect(await alarmAt(board)).toBe(T0 + 3 * 24 * HOUR);
  });
});
