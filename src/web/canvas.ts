import type { ImageMime } from "../domain/image-type";

/**
 * Canvas で描き直す。ブラウザでしか動かないので、自動のテストはせず、T-81 で実機で確かめる。
 * 向きは imageOrientation: "from-image" で画素に反映する（AC-3-10）。
 */
export async function drawToBytes(
  source: Uint8Array,
  sourceMime: ImageMime,
  options: { mime: string; quality?: number; maxSide?: number },
): Promise<Uint8Array> {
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
  return new Uint8Array(await blob.arrayBuffer());
}
