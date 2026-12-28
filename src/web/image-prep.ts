import { jpegOrientation, stripGif, stripJpeg, stripPng, stripWebp } from "../domain/image-meta";
import { type ImageMime, sniffImageType } from "../domain/image-type";

export type ImageDeps = {
  /**
   * 画像を描き直して、同じ形式で書き出す。JPEG の向き（EXIF）は画素に反映する。
   * 描き直した画像にはメタデータが残らない。
   */
  redraw(bytes: Uint8Array, mime: ImageMime): Promise<Uint8Array>;
  /**
   * 画像を描き直して、指定の形式と品質で書き出す。maxSide を渡したら、長い辺をそれ以下に縮める。
   * その形式で書き出せないブラウザでは、別の形式（PNG）で返ってくる。
   */
  encode(
    bytes: Uint8Array,
    mime: ImageMime,
    out: { mime: string; quality?: number; maxSide?: number },
  ): Promise<{ bytes: Uint8Array; mime: string }>;
};

/** 縮小版の長い辺（AC-10-3）。 */
export const THUMB_SIDE = 480;

/** 上限を超えたときに試す品質。高いほうから順に試す。 */
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3];

export type PreparedImage =
  | {
      ok: true;
      original: { bytes: Uint8Array; mime: ImageMime };
      thumb: { bytes: Uint8Array; mime: ImageMime };
    }
  | { ok: false; reason: "unsupported" | "too-large" };

/**
 * 送る前の処理（design.md 6 章）。形式を先頭のバイトで確かめ、メタデータを取り除き、
 * 上限を超えていたら圧縮し、縮小版を作る（AC-3-4、AC-3-5、AC-3-8、AC-3-9、AC-10-3）。
 */
export async function prepareImage(
  source: Uint8Array,
  limitBytes: number,
  deps: ImageDeps,
): Promise<PreparedImage> {
  const sourceMime = sniffImageType(source);
  if (sourceMime === null) return { ok: false, reason: "unsupported" };
  const cleaned = await removeMetadata(source, sourceMime, deps);
  const cleanedMime = sniffImageType(cleaned) ?? sourceMime;
  const original =
    cleaned.length <= limitBytes
      ? { bytes: cleaned, mime: cleanedMime }
      : await compress(cleaned, cleanedMime, limitBytes, deps);
  if (original === null) return { ok: false, reason: "too-large" };
  const thumb = await smallest(cleaned, cleanedMime, { quality: 0.8, maxSide: THUMB_SIDE }, deps);
  return { ok: true, original, thumb };
}

/** WebP（書き出せなければ JPEG）にして、品質を下げながら上限以下にする。できなければ null。 */
async function compress(
  bytes: Uint8Array,
  mime: ImageMime,
  limitBytes: number,
  deps: ImageDeps,
): Promise<{ bytes: Uint8Array; mime: ImageMime } | null> {
  for (const quality of QUALITIES) {
    const out = await smallest(bytes, mime, { quality }, deps);
    if (out.bytes.length <= limitBytes) return out;
  }
  return null;
}

/** WebP で書き出す。WebP で書き出せないブラウザでは JPEG にする。 */
async function smallest(
  bytes: Uint8Array,
  mime: ImageMime,
  options: { quality: number; maxSide?: number },
  deps: ImageDeps,
): Promise<{ bytes: Uint8Array; mime: ImageMime }> {
  const webp = await deps.encode(bytes, mime, { mime: "image/webp", ...options });
  if (webp.mime === "image/webp") return { bytes: webp.bytes, mime: "image/webp" };
  const jpeg = await deps.encode(bytes, mime, { mime: "image/jpeg", ...options });
  return { bytes: jpeg.bytes, mime: "image/jpeg" };
}

/**
 * 送る前にメタデータを取り除く（AC-3-9）。向きが 1 以外の JPEG は描き直す（AC-3-10）。
 * 形が読めず取り除けないときも、描き直してメタデータを残さない。
 */
export async function removeMetadata(
  bytes: Uint8Array,
  mime: ImageMime,
  deps: Pick<ImageDeps, "redraw">,
): Promise<Uint8Array> {
  if (mime === "image/jpeg") {
    if (jpegOrientation(bytes) !== 1) return deps.redraw(bytes, mime);
    return stripJpeg(bytes) ?? deps.redraw(bytes, mime);
  }
  const strip = { "image/png": stripPng, "image/webp": stripWebp, "image/gif": stripGif }[mime];
  return strip(bytes) ?? deps.redraw(bytes, mime);
}
