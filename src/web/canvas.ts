import type { ImageMime } from "../domain/image-type";
import type { ImageDeps } from "./image-prep";

/**
 * Canvas で描き直す。ブラウザでしか動かないので、自動のテストはせず、T-81 で実機で確かめる。
 * 向きは imageOrientation: "from-image" で画素に反映する（AC-3-10）。
 */
export async function drawToBytes(
  source: Uint8Array,
  sourceMime: ImageMime,
  options: { mime: string; quality?: number; maxSide?: number },
): Promise<{ bytes: Uint8Array; mime: string }> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(source)], { type: sourceMime }), {
    imageOrientation: "from-image",
  });
  const scale = options.maxSide
    ? Math.min(1, options.maxSide / Math.max(bitmap.width, bitmap.height))
    : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, options.mime, options.quality),
  );
  if (blob === null) throw new Error("画像を書き出せなかった");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
}

/** ブラウザで使う ImageDeps。描き直すときは、JPEG は JPEG、それ以外は PNG で書き出す（画質を落とさない）。 */
export const browserImageDeps: ImageDeps = {
  redraw: async (bytes, mime) =>
    (
      await drawToBytes(bytes, mime, {
        mime: mime === "image/jpeg" ? "image/jpeg" : "image/png",
        quality: 0.92,
      })
    ).bytes,
  encode: (bytes, mime, out) => drawToBytes(bytes, mime, out),
};
