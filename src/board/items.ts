/**
 * items の表の読み書き（design.md 2 章）。Board の中から、SQLite に対してだけ使う。
 * 判断（寿命、変更の一覧）は src/domain の関数に任せ、ここは行の出し入れに絞る。
 */
import { buildChanges, type Changes, type ItemRow, type ItemView } from "../domain/changes";
import { IMAGE_MIMES, type ImageMime } from "../domain/image-type";
import { expiresAt, isExpired, type Lifetime, resolveLifetime } from "../domain/lifetime";
import { isUlid } from "../domain/ulid";
import {
  DEFAULT_SETTINGS,
  type Settings,
  type SettingsError,
  type TextValidation,
  validateSettings,
  validateText,
} from "../domain/validation";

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

/** 今の変更の番号。 */
export function currentSeq(sql: SqlStorage): number {
  return readMetaNumber(sql, "seq");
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

export type SettingsResult = { ok: true; value: Settings } | { ok: false; errors: SettingsError[] };

/** 設定を確かめてから保存する。置いてある項目には触らない（AC-12-5）。 */
export function writeSettings(sql: SqlStorage, input: unknown): SettingsResult {
  const checked = validateSettings(input);
  if (!checked.ok) return checked;
  const { textLimitBytes, imageLimitBytes, defaultLifetime } = checked.value;
  sql.exec(
    `INSERT INTO settings (id, text_limit_bytes, image_limit_bytes, default_lifetime)
     VALUES (1, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET text_limit_bytes = excluded.text_limit_bytes,
       image_limit_bytes = excluded.image_limit_bytes, default_lifetime = excluded.default_lifetime`,
    textLimitBytes,
    imageLimitBytes,
    defaultLifetime,
  );
  return checked;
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
export type WriteResult =
  | { ok: true; item: ItemView }
  | { ok: false; error: WriteError }
  | { ok: false; error: "too-large"; limitBytes: number };
export type WriteError =
  | "invalid-id"
  | "invalid-slot"
  | "blank"
  | "not-found"
  | "not-text"
  | "restore-expired"
  | "unsupported-image";

/** 消してから元に戻せる時間（AC-5-4、design.md 2 章）。 */
export const RESTORE_WINDOW_MS = 10_000;

function rejectText(checked: Exclude<TextValidation, { ok: true }>): WriteResult {
  return checked.reason === "too-large"
    ? { ok: false, error: "too-large", limitBytes: checked.limitBytes }
    : { ok: false, error: "blank" };
}

export function isSlot(slot: unknown): slot is number {
  return typeof slot === "number" && Number.isInteger(slot) && slot >= 0 && slot <= 6;
}

function insertRow(sql: SqlStorage, row: ItemRow): void {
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
}

/** テキストの項目を追加する。同じ id がすでにあれば、追加せずにそれを返す（送り直しに備える）。 */
export function insertText(sql: SqlStorage, input: NewText, now: number): WriteResult {
  if (!isUlid(input.id)) return { ok: false, error: "invalid-id" };
  if (!isSlot(input.slot)) return { ok: false, error: "invalid-slot" };

  const existing = findItem(sql, input.id);
  if (existing) return { ok: true, item: toView(existing) };

  const settings = readSettings(sql);
  const checked = validateText(input.body, settings.textLimitBytes);
  if (!checked.ok) return rejectText(checked);

  const lifetime = resolveLifetime(input.lifetime, settings.defaultLifetime);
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
  insertRow(sql, row);
  return { ok: true, item: toView(row) };
}

export type NewImage = {
  id: string;
  slot: number;
  mime: string;
  bytes: number;
  lifetime?: Lifetime | undefined;
};

/**
 * 画像の項目を追加する。画像そのものは Worker が R2 に置き、ここには形式と大きさだけを置く。
 * 大きさは設定の画像の上限で確かめる（AC-12-3）。同じ id がすでにあれば、それを返す。
 */
export function insertImage(sql: SqlStorage, input: NewImage, now: number): WriteResult {
  if (!isUlid(input.id)) return { ok: false, error: "invalid-id" };
  if (!isSlot(input.slot)) return { ok: false, error: "invalid-slot" };
  if (!IMAGE_MIMES.includes(input.mime as ImageMime)) {
    return { ok: false, error: "unsupported-image" };
  }

  const existing = findItem(sql, input.id);
  if (existing) return { ok: true, item: toView(existing) };

  const settings = readSettings(sql);
  if (input.bytes > settings.imageLimitBytes) {
    return { ok: false, error: "too-large", limitBytes: settings.imageLimitBytes };
  }
  const lifetime = resolveLifetime(input.lifetime, settings.defaultLifetime);
  const row: ItemRow = {
    id: input.id,
    slot: input.slot,
    kind: "image",
    body: null,
    imageMime: input.mime,
    imageBytes: input.bytes,
    encryption: "none",
    lifetime,
    expiresAt: expiresAt(lifetime, now),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    seq: nextSeq(sql),
  };
  insertRow(sql, row);
  return { ok: true, item: toView(row) };
}

/** 生きている（消していない、寿命を過ぎていない）項目だけを探す。 */
function findAlive(sql: SqlStorage, id: string, now: number): ItemRow | null {
  const row = findItem(sql, id);
  if (!row || row.deletedAt !== null || isExpired(row.expiresAt, now)) return null;
  return row;
}

/** 生きている画像の項目の形式。消した、寿命を過ぎた、画像でない項目なら null（AC-6-6）。 */
export function findAliveImageMime(sql: SqlStorage, id: string, now: number): string | null {
  const row = findAlive(sql, id, now);
  return row?.kind === "image" ? row.imageMime : null;
}

export type TextUpdate = { id: string; body: string };

/**
 * テキストを書き換え、寿命を数え直す（AC-5-1、AC-6-3）。
 * Board は届いた順に 1 件ずつ処理するので、あとから届いた書き換えが残る（AC-5-5）。
 */
export function updateText(sql: SqlStorage, input: TextUpdate, now: number): WriteResult {
  const row = findAlive(sql, input.id, now);
  if (!row) return { ok: false, error: "not-found" };
  if (row.kind !== "text") return { ok: false, error: "not-text" };
  const checked = validateText(input.body, readSettings(sql).textLimitBytes);
  if (!checked.ok) return rejectText(checked);

  const updated: ItemRow = {
    ...row,
    body: input.body,
    updatedAt: now,
    expiresAt: expiresAt(row.lifetime, now),
    seq: nextSeq(sql),
  };
  sql.exec(
    "UPDATE items SET body = ?, updated_at = ?, expires_at = ?, seq = ? WHERE id = ?",
    updated.body,
    updated.updatedAt,
    updated.expiresAt,
    updated.seq,
    updated.id,
  );
  return { ok: true, item: toView(updated) };
}

export type DeleteResult = { ok: true; seq: number } | { ok: false; error: "not-found" };

/** 墓石にする。中身は元に戻すために残し、片付けはアラームが行う（T-24）。 */
export function deleteItem(sql: SqlStorage, id: string, now: number): DeleteResult {
  if (!findAlive(sql, id, now)) return { ok: false, error: "not-found" };
  const seq = nextSeq(sql);
  sql.exec("UPDATE items SET deleted_at = ?, seq = ? WHERE id = ?", now, seq, id);
  return { ok: true, seq };
}

export type ConsumeResult =
  | { ok: true; consumed: true; seq: number }
  | { ok: true; consumed: false }
  | { ok: false; error: "not-found" };

/**
 * 「1 回コピーしたら消える」の項目を、中身ごと消す（AC-6-4）。
 * ほかの寿命の項目では何もしない。中身をすぐ消すので、元に戻せない。
 */
export function consumeItem(sql: SqlStorage, id: string, now: number): ConsumeResult {
  const row = findAlive(sql, id, now);
  if (!row) return { ok: false, error: "not-found" };
  if (row.lifetime !== "once") return { ok: true, consumed: false };
  const seq = nextSeq(sql);
  // 寿命もここで終わらせる。元に戻せず、画像はアラームがすぐ R2 から消す
  sql.exec(
    "UPDATE items SET deleted_at = ?, expires_at = ?, body = NULL, seq = ? WHERE id = ?",
    now,
    now,
    seq,
    id,
  );
  return { ok: true, consumed: true, seq };
}

/** 中身がまだ残っているか。テキストは body、画像は R2 から消したら image_mime を空にする。 */
function hasContent(row: ItemRow): boolean {
  return row.kind === "text" ? row.body !== null : row.imageMime !== null;
}

/** 消してから 10 秒以内なら、墓石を生きている項目に戻す（AC-5-4）。 */
export function restoreItem(sql: SqlStorage, id: string, now: number): WriteResult {
  const row = findItem(sql, id);
  if (!row || row.deletedAt === null || !hasContent(row) || isExpired(row.expiresAt, now)) {
    return { ok: false, error: "not-found" };
  }
  if (now - row.deletedAt >= RESTORE_WINDOW_MS) {
    return { ok: false, error: "restore-expired" };
  }
  const restored: ItemRow = { ...row, deletedAt: null, seq: nextSeq(sql) };
  sql.exec("UPDATE items SET deleted_at = NULL, seq = ? WHERE id = ?", restored.seq, id);
  return { ok: true, item: toView(restored) };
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
