import { jpegOrientation, stripGif, stripJpeg, stripPng, stripWebp } from "../domain/image-meta";
import type { ImageMime } from "../domain/image-type";

export type ImageDeps = {
  /**
   * 画像を描き直して、同じ形式で書き出す。JPEG の向き（EXIF）は画素に反映する。
   * 描き直した画像にはメタデータが残らない。
   */
  redraw(bytes: Uint8Array, mime: ImageMime): Promise<Uint8Array>;
};

/**
 * 送る前にメタデータを取り除く（AC-3-9）。向きが 1 以外の JPEG は描き直す（AC-3-10）。
 * 形が読めず取り除けないときも、描き直してメタデータを残さない。
 */
export async function removeMetadata(
  bytes: Uint8Array,
  mime: ImageMime,
  deps: ImageDeps,
): Promise<Uint8Array> {
  if (mime === "image/jpeg") {
    if (jpegOrientation(bytes) !== 1) return deps.redraw(bytes, mime);
    return stripJpeg(bytes) ?? deps.redraw(bytes, mime);
  }
  const strip = { "image/png": stripPng, "image/webp": stripWebp, "image/gif": stripGif }[mime];
  return strip(bytes) ?? deps.redraw(bytes, mime);
}
