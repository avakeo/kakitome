/**
 * 変更の一覧の組み立て（spec.md AC-7-6、design.md 3 章・4 章）。
 * GET /api/changes?since=<seq> の中身を、保存先に依らずに決める。
 */
import { isExpired, type Lifetime } from "./lifetime";

/** items の表の 1 行（design.md 2 章）。 */
export type ItemRow = {
  id: string;
  slot: number;
  kind: "text" | "image";
  body: string | null;
  imageMime: string | null;
  imageBytes: number | null;
  encryption: string;
  lifetime: Lifetime;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  seq: number;
};

/** 端末に返す項目。消した時刻は、消えた id の一覧で伝えるので含めない。 */
export type ItemView = Omit<ItemRow, "deletedAt">;

export type Changes = {
  /** true なら、端末は手元の項目を items で全部置き換える。 */
  reset: boolean;
  /** 次に since として送る番号。 */
  seq: number;
  items: ItemView[];
  /** 消した、または寿命を過ぎた項目の id。 */
  deleted: string[];
};

export type BuildChangesInput = {
  rows: readonly ItemRow[];
  since: number;
  /** これより前の変更は、墓石を片付けたので追えない。 */
  minSeq: number;
  latestSeq: number;
  now: number;
};

function isGone(row: ItemRow, now: number): boolean {
  return row.deletedAt !== null || isExpired(row.expiresAt, now);
}

function toView({ deletedAt: _deletedAt, ...view }: ItemRow): ItemView {
  return view;
}

export function buildChanges({ rows, since, minSeq, latestSeq, now }: BuildChangesInput): Changes {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);

  // 墓石を片付けた後の番号から聞かれたら、差分は作れないので全部を返し直す
  if (since < minSeq) {
    const items = sorted.filter((row) => !isGone(row, now)).map(toView);
    return { reset: true, seq: latestSeq, items, deleted: [] };
  }

  const items: ItemView[] = [];
  const deleted: string[] = [];
  for (const row of sorted) {
    if (row.seq <= since) continue;
    if (isGone(row, now)) deleted.push(row.id);
    else items.push(toView(row));
  }
  return { reset: false, seq: latestSeq, items, deleted };
}
