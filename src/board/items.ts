/**
 * items の表の読み書き（design.md 2 章）。Board の中から、SQLite に対してだけ使う。
 * 判断（寿命、変更の一覧）は src/domain の関数に任せ、ここは行の出し入れに絞る。
 */
import { buildChanges, type Changes, type ItemRow, type ItemView } from "../domain/changes";
import { expiresAt, type Lifetime, resolveLifetime } from "../domain/lifetime";
import { isUlid } from "../domain/ulid";
import { DEFAULT_SETTINGS, type Settings } from "../domain/validation";

type ItemRecord = {
  id: string;
  slot: number;
  kind: "text" | "image";
  body: string | null;
  image_mime: string | null;
  image_bytes: number | null;
  encryption: string;
  lifetime: Lifetime;
  expires_at: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  seq: number;
};

function toRow(r: ItemRecord): ItemRow {
  return {
    id: r.id,
    slot: r.slot,
    kind: r.kind,
    body: r.body,
    imageMime: r.image_mime,
    imageBytes: r.image_bytes,
    encryption: r.encryption,
    lifetime: r.lifetime,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at,
    seq: r.seq,
  };
}

function toView({ deletedAt: _deletedAt, ...view }: ItemRow): ItemView {
  return view;
}

function readMetaNumber(sql: SqlStorage, key: string): number {
  const row = sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
  return row ? Number(row.value) : 0;
}

/** 変更の番号を 1 つ進めて返す。Board は 1 件ずつ処理するので、番号は重ならない。 */
export function nextSeq(sql: SqlStorage): number {
  const next = readMetaNumber(sql, "seq") + 1;
  sql.exec(
    "INSERT INTO meta (key, value) VALUES ('seq', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    String(next),
  );
  return next;
}

export function readSettings(sql: SqlStorage): Settings {
  const row = sql
    .exec<{ text_limit_bytes: number; image_limit_bytes: number; default_lifetime: Lifetime }>(
      "SELECT text_limit_bytes, image_limit_bytes, default_lifetime FROM settings WHERE id = 1",
    )
    .toArray()[0];
  if (!row) return DEFAULT_SETTINGS;
  return {
    textLimitBytes: row.text_limit_bytes,
    imageLimitBytes: row.image_limit_bytes,
    defaultLifetime: row.default_lifetime,
  };
}

export function findItem(sql: SqlStorage, id: string): ItemRow | null {
  const record = sql.exec<ItemRecord>("SELECT * FROM items WHERE id = ?", id).toArray()[0];
  return record ? toRow(record) : null;
}

export type NewText = { id: string; slot: number; body: string; lifetime?: Lifetime | undefined };

/**
 * 書き込みの結果。入力の間違いは起こりうる結果なので、例外ではなく値で返す
 * （Worker が Problem Details に変える）。
 */
export type WriteResult = { ok: true; item: ItemView } | { ok: false; error: WriteError };
export type WriteError = "invalid-id" | "invalid-slot";

function isSlot(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 0 && slot <= 6;
}

/** テキストの項目を追加する。同じ id がすでにあれば、追加せずにそれを返す（送り直しに備える）。 */
export function insertText(sql: SqlStorage, input: NewText, now: number): WriteResult {
  if (!isUlid(input.id)) return { ok: false, error: "invalid-id" };
  if (!isSlot(input.slot)) return { ok: false, error: "invalid-slot" };

  const existing = findItem(sql, input.id);
  if (existing) return { ok: true, item: toView(existing) };

  const lifetime = resolveLifetime(input.lifetime, readSettings(sql).defaultLifetime);
  const row: ItemRow = {
    id: input.id,
    slot: input.slot,
    kind: "text",
    body: input.body,
    imageMime: null,
    imageBytes: null,
    encryption: "none",
    lifetime,
    expiresAt: expiresAt(lifetime, now),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    seq: nextSeq(sql),
  };
  sql.exec(
    `INSERT INTO items (id, slot, kind, body, image_mime, image_bytes, encryption, lifetime,
       expires_at, created_at, updated_at, deleted_at, seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.slot,
    row.kind,
    row.body,
    row.imageMime,
    row.imageBytes,
    row.encryption,
    row.lifetime,
    row.expiresAt,
    row.createdAt,
    row.updatedAt,
    row.deletedAt,
    row.seq,
  );
  return { ok: true, item: toView(row) };
}

export function readChanges(sql: SqlStorage, since: number, now: number): Changes {
  const minSeq = readMetaNumber(sql, "min_seq");
  const latestSeq = readMetaNumber(sql, "seq");
  // 差分を作れないときは全部、作れるときは since より後だけを読む
  const records =
    since < minSeq
      ? sql.exec<ItemRecord>("SELECT * FROM items").toArray()
      : sql.exec<ItemRecord>("SELECT * FROM items WHERE seq > ?", since).toArray();
  return buildChanges({ rows: records.map(toRow), since, minSeq, latestSeq, now });
}
