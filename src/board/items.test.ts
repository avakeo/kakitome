import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createUlidFactory } from "../domain/ulid";

const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const newId = createUlidFactory();

function unwrap<T>(result: { ok: true; item: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`追加に失敗した: ${result.error}`);
  return result.item;
}

async function boardAt(name: string, now: number) {
  const stub = env.BOARD.get(env.BOARD.idFromName(name));
  await runInDurableObject(stub, (instance) => {
    instance.now = () => now;
  });
  return stub;
}

describe("テキストの項目の追加と変更の一覧（T-20）", () => {
  it("AC-2-1 追加した項目が、変更の一覧に出る", async () => {
    const board = await boardAt("add-1", T0);
    const id = newId(T0);
    const added = unwrap(await board.addText({ id, slot: 2, body: "こんにちは" }));

    expect(added).toMatchObject({
      id,
      slot: 2,
      kind: "text",
      body: "こんにちは",
      encryption: "none",
      lifetime: "24h",
      createdAt: T0,
      updatedAt: T0,
      expiresAt: T0 + 24 * HOUR,
      seq: 1,
    });

    const changes = await board.getChanges(0);
    expect(changes.seq).toBe(1);
    expect(changes.items).toEqual([added]);
  });

  it("AC-6-1 寿命を選んだときは、選んだ寿命で保存する", async () => {
    const board = await boardAt("add-lifetime", T0);
    const added = unwrap(
      await board.addText({ id: newId(T0), slot: 0, body: "a", lifetime: "10m" }),
    );
    expect(added.lifetime).toBe("10m");
    expect(added.expiresAt).toBe(T0 + 10 * 60 * 1000);
  });

  it("AC-7-1 開いたときに、すべての項目を番号の順に取れる", async () => {
    const board = await boardAt("open-all", T0);
    const a = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "a" }));
    const b = unwrap(await board.addText({ id: newId(T0), slot: 1, body: "b" }));
    const c = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "c" }));

    const changes = await board.getChanges(0);
    expect(changes.items.map((item) => item.body)).toEqual(["a", "b", "c"]);
    expect([a.seq, b.seq, c.seq]).toEqual([1, 2, 3]);
    expect(changes.seq).toBe(3);
  });

  it("AC-7-6 since を渡すと、それより後に変わった項目だけを返す", async () => {
    const board = await boardAt("since", T0);
    await board.addText({ id: newId(T0), slot: 0, body: "a" });
    await board.addText({ id: newId(T0), slot: 0, body: "b" });

    const changes = await board.getChanges(1);
    expect(changes.reset).toBe(false);
    expect(changes.items.map((item) => item.body)).toEqual(["b"]);
  });

  it("同じ id で 2 回送っても、項目は 1 つで、番号も増えない", async () => {
    const board = await boardAt("idempotent", T0);
    const id = newId(T0);
    const first = unwrap(await board.addText({ id, slot: 0, body: "a" }));
    const second = unwrap(await board.addText({ id, slot: 0, body: "a" }));

    expect(second).toEqual(first);
    const changes = await board.getChanges(0);
    expect(changes.items).toHaveLength(1);
    expect(changes.seq).toBe(1);
  });

  it("ULID の形でない id、0〜6 の外のスロットは断る", async () => {
    const board = await boardAt("invalid", T0);
    expect(await board.addText({ id: "not-a-ulid", slot: 0, body: "a" })).toEqual({
      ok: false,
      error: "invalid-id",
    });
    for (const slot of [7, -1, 1.5]) {
      expect(await board.addText({ id: newId(T0), slot, body: "a" })).toEqual({
        ok: false,
        error: "invalid-slot",
      });
    }
    expect((await board.getChanges(0)).items).toHaveLength(0);
  });
});
