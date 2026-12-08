import { describe, expect, it } from "vitest";
import { buildChanges, type ItemRow } from "./changes";

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const HOUR = 60 * 60 * 1000;

function row(id: string, seq: number, overrides: Partial<ItemRow> = {}): ItemRow {
  return {
    id,
    slot: 0,
    kind: "text",
    body: `body-${id}`,
    imageMime: null,
    imageBytes: null,
    encryption: "none",
    lifetime: "24h",
    expiresAt: NOW + HOUR,
    createdAt: NOW - HOUR,
    updatedAt: NOW - HOUR,
    deletedAt: null,
    seq,
    ...overrides,
  };
}

const ids = (items: { id: string }[]) => items.map((item) => item.id);

describe("変更の一覧（AC-7-6）", () => {
  it("AC-7-6 since より後に変わった項目だけを返し、最新の番号を返す", () => {
    const rows = [row("a", 1), row("b", 2), row("c", 3)];
    const result = buildChanges({ rows, since: 1, minSeq: 0, latestSeq: 3, now: NOW });
    expect(result.reset).toBe(false);
    expect(result.seq).toBe(3);
    expect(ids(result.items)).toEqual(["b", "c"]);
    expect(result.deleted).toEqual([]);
  });

  it("AC-7-6 since が最新なら、何も返さない", () => {
    const rows = [row("a", 1), row("b", 2)];
    const result = buildChanges({ rows, since: 2, minSeq: 0, latestSeq: 2, now: NOW });
    expect(result).toEqual({ reset: false, seq: 2, items: [], deleted: [] });
  });

  it("AC-7-6 消した項目（墓石）は、中身を返さず、消えた id として返す", () => {
    const rows = [row("a", 2), row("b", 3, { deletedAt: NOW - 1000, body: null })];
    const result = buildChanges({ rows, since: 1, minSeq: 0, latestSeq: 3, now: NOW });
    expect(ids(result.items)).toEqual(["a"]);
    expect(result.deleted).toEqual(["b"]);
  });

  it("AC-6-6 寿命を過ぎた項目は、アラームがまだ消していなくても中身を返さない", () => {
    const rows = [row("alive", 2), row("expired", 3, { expiresAt: NOW })];
    const result = buildChanges({ rows, since: 0, minSeq: 0, latestSeq: 3, now: NOW });
    expect(ids(result.items)).toEqual(["alive"]);
    expect(result.deleted).toEqual(["expired"]);
  });

  it("AC-7-6 since が min_seq より古いときは、reset を付けて、生きている項目を全部返す", () => {
    const rows = [
      row("old", 3),
      row("new", 9),
      row("gone", 10, { deletedAt: NOW - 1000, body: null }),
      row("expired", 11, { expiresAt: NOW - 1 }),
    ];
    const result = buildChanges({ rows, since: 4, minSeq: 5, latestSeq: 11, now: NOW });
    expect(result.reset).toBe(true);
    expect(result.seq).toBe(11);
    expect(ids(result.items)).toEqual(["old", "new"]);
    expect(result.deleted).toEqual([]);
  });

  it("AC-7-6 since が min_seq ちょうどなら、差分だけを返す", () => {
    const rows = [row("old", 3), row("new", 9)];
    const result = buildChanges({ rows, since: 5, minSeq: 5, latestSeq: 9, now: NOW });
    expect(result.reset).toBe(false);
    expect(ids(result.items)).toEqual(["new"]);
  });

  it("AC-7-6 項目は番号の順に並べる（渡された行の順に依らない）", () => {
    const rows = [row("c", 7), row("a", 5), row("b", 6)];
    const result = buildChanges({ rows, since: 0, minSeq: 0, latestSeq: 7, now: NOW });
    expect(ids(result.items)).toEqual(["a", "b", "c"]);
  });

  it("AC-7-6 返す項目には、消した時刻の欄を含めない", () => {
    const result = buildChanges({
      rows: [row("a", 1)],
      since: 0,
      minSeq: 0,
      latestSeq: 1,
      now: NOW,
    });
    expect(result.items[0]).not.toHaveProperty("deletedAt");
    expect(result.items[0]).toMatchObject({ id: "a", body: "body-a", seq: 1 });
  });
});
