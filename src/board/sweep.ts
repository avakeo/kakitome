/**
 * 寿命が来た項目と墓石の片付け（design.md 5 章）。Board のアラームから呼ぶ。
 * アラームは 1 個の Durable Object に 1 つだけなので、片付けのたびに次の時刻を計算し直す。
 */

import { NEVER } from "../domain/lifetime";
import { nextSeq, RESTORE_WINDOW_MS } from "./items";

/** 墓石を残す時間。端末がこの間に一度も同期しなければ、次は reset で全部を取り直す。 */
export const TOMBSTONE_TTL_MS = 25 * 60 * 60 * 1000;

/**
 * 画像の墓石のうち、R2 から消すものの条件。寿命で消えたもの（コピーで消えたものを含む）はすぐ、
 * 削除したものは元に戻せる 10 秒を過ぎてから消す。消し終えたら image_mime を空にする。
 */
const IMAGE_TO_REMOVE = `kind = 'image' AND deleted_at IS NOT NULL AND image_mime IS NOT NULL`;
const IMAGE_REMOVE_AT = `CASE WHEN expires_at <= deleted_at THEN deleted_at ELSE deleted_at + ? END`;
/** 行を消してよい墓石。画像は R2 から消し終えたものだけ。 */
const ROW_REMOVABLE = `deleted_at IS NOT NULL AND deleted_at + ? <= ? AND (kind = 'text' OR image_mime IS NULL)`;

/**
 * 時刻を過ぎたものを全部片付ける。遅れて呼ばれても、たまった分をまとめて片付ける。
 * R2 から消す画像の id を返す。Board は R2 から消してから markImagesRemoved を呼ぶ。
 */
export function sweep(sql: SqlStorage, now: number): string[] {
  // 1. 寿命が来た生きている項目：中身を消して墓石にする（元に戻せないので、中身はすぐ消す）
  const expired = sql
    .exec<{ id: string }>(
      "SELECT id FROM items WHERE deleted_at IS NULL AND expires_at <= ? ORDER BY expires_at",
      now,
    )
    .toArray();
  for (const { id } of expired) {
    sql.exec(
      "UPDATE items SET deleted_at = ?, body = NULL, seq = ? WHERE id = ?",
      now,
      nextSeq(sql),
      id,
    );
  }

  // 2. 元に戻せる時間を過ぎた墓石：中身を消す（番号は進めない。端末にはもう消えたと届いている）
  sql.exec(
    "UPDATE items SET body = NULL WHERE deleted_at IS NOT NULL AND deleted_at + ? <= ? AND body IS NOT NULL",
    RESTORE_WINDOW_MS,
    now,
  );

  // 3. 残す時間を過ぎた墓石：行を消し、それより前の番号からは差分を作れないことを記録する
  const removable = sql
    .exec<{ max_seq: number | null }>(
      `SELECT MAX(seq) AS max_seq FROM items WHERE ${ROW_REMOVABLE}`,
      TOMBSTONE_TTL_MS,
      now,
    )
    .one();
  if (removable.max_seq !== null) {
    sql.exec(`DELETE FROM items WHERE ${ROW_REMOVABLE}`, TOMBSTONE_TTL_MS, now);
    sql.exec(
      `INSERT INTO meta (key, value) VALUES ('min_seq', ?)
       ON CONFLICT (key) DO UPDATE SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))`,
      String(removable.max_seq),
    );
  }

  // 4. R2 から消す画像
  return sql
    .exec<{ id: string }>(
      `SELECT id FROM items WHERE ${IMAGE_TO_REMOVE} AND ${IMAGE_REMOVE_AT} <= ?`,
      RESTORE_WINDOW_MS,
      now,
    )
    .toArray()
    .map((row) => row.id);
}

/** R2 から消し終えた画像の印を付ける。 */
export function markImagesRemoved(sql: SqlStorage, ids: string[]): void {
  for (const id of ids) sql.exec("UPDATE items SET image_mime = NULL WHERE id = ?", id);
}

/** 次に片付けが要る時刻。なければ null。 */
export function nextWakeAt(sql: SqlStorage): number | null {
  const row = sql
    .exec<{ at: number | null }>(
      `SELECT MIN(at) AS at FROM (
         SELECT MIN(expires_at) AS at FROM items WHERE deleted_at IS NULL AND expires_at < ${NEVER}
         UNION ALL
         SELECT MIN(deleted_at) + ? FROM items WHERE deleted_at IS NOT NULL AND body IS NOT NULL
         UNION ALL
         SELECT MIN(${IMAGE_REMOVE_AT}) FROM items WHERE ${IMAGE_TO_REMOVE}
         UNION ALL
         SELECT MIN(deleted_at) + ? FROM items
           WHERE deleted_at IS NOT NULL AND (kind = 'text' OR image_mime IS NULL)
       )`,
      RESTORE_WINDOW_MS,
      RESTORE_WINDOW_MS,
      TOMBSTONE_TTL_MS,
    )
    .one();
  return row.at;
}
