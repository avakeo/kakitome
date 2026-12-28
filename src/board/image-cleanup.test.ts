import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { boardAt, HOUR, MINUTE, newId, setNow, T0, unwrap } from "./test-helpers";

type Stub = Awaited<ReturnType<typeof boardAt>>;

const keys = (id: string) => [`images/${id}/original`, `images/${id}/thumb`];

async function addImage(board: Stub, lifetime: "10m" | "24h" | "once" = "24h") {
  const id = newId(T0);
  for (const key of keys(id)) await env.IMAGES.put(key, new Uint8Array([1, 2, 3]));
  const item = unwrap(await board.addImage({ id, slot: 0, mime: "image/png", bytes: 3, lifetime }));
  return item;
}

async function inR2(id: string): Promise<boolean[]> {
  return Promise.all(keys(id).map(async (key) => (await env.IMAGES.head(key)) !== null));
}

async function alarmAt(board: Stub): Promise<number | null> {
  return runInDurableObject(board, (_instance, state) => state.storage.getAlarm());
}

describe("画像のファイルの片付け（T-43）", () => {
  it("AC-6-6 寿命が来た画像は、アラームのあとで R2 に残っていない", async () => {
    const board = await boardAt("image-sweep-expire", T0);
    const item = await addImage(board, "10m");

    await setNow(board, T0 + 10 * MINUTE);
    expect(await runDurableObjectAlarm(board)).toBe(true);
    expect(await inR2(item.id)).toEqual([false, false]);
    expect((await board.getChanges(item.seq)).deleted).toEqual([item.id]);
  });

  it("AC-5-4 AC-6-6 消した画像は 10 秒は元に戻せ、10 秒を過ぎたらアラームで R2 から消える", async () => {
    const board = await boardAt("image-sweep-delete", T0);
    const kept = await addImage(board);
    const gone = await addImage(board);
    await board.deleteItem(kept.id);
    await board.deleteItem(gone.id);

    await setNow(board, T0 + 9 * 1000);
    unwrap(await board.restoreItem(kept.id));
    expect(await alarmAt(board)).toBe(T0 + 10 * 1000);

    await setNow(board, T0 + 10 * 1000);
    expect(await runDurableObjectAlarm(board)).toBe(true);
    expect(await inR2(gone.id)).toEqual([false, false]);
    expect(await inR2(kept.id)).toEqual([true, true]);
    expect(await board.restoreItem(gone.id)).toMatchObject({ ok: false });
  });

  it("AC-6-4 1 回コピーで消える画像は、コピーしたら元に戻せず、すぐ R2 から消す", async () => {
    const board = await boardAt("image-sweep-consume", T0);
    const item = await addImage(board, "once");
    await board.consumeItem(item.id);

    expect(await board.restoreItem(item.id)).toEqual({ ok: false, error: "not-found" });
    expect(await alarmAt(board)).toBe(T0);
    expect(await runDurableObjectAlarm(board)).toBe(true);
    expect(await inR2(item.id)).toEqual([false, false]);
  });

  it("R2 から消し終わった画像の墓石は、25 時間たったら行も消す", async () => {
    const board = await boardAt("image-sweep-tombstone", T0);
    const item = await addImage(board, "10m");
    await setNow(board, T0 + 10 * MINUTE);
    await runDurableObjectAlarm(board);

    await setNow(board, T0 + 10 * MINUTE + 25 * HOUR);
    await runDurableObjectAlarm(board);
    const rows = await runInDurableObject(board, (_i, state) =>
      state.storage.sql.exec("SELECT id FROM items WHERE id = ?", item.id).toArray(),
    );
    expect(rows).toEqual([]);
    expect(await alarmAt(board)).toBeNull();
  });
});
