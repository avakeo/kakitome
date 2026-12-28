/** テスト用の PNG、WebP、GIF を組み立てる。画素のデータは本物ではないが、チャンクやブロックの並びは本物と同じ。 */

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const u32be = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const u32le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

function crc32(bytes: number[]): number {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: number[]): number[] {
  const body = [...ascii(type), ...data];
  return [...u32be(data.length), ...body, ...u32be(crc32(body))];
}

/** 位置情報などを入れた PNG。 */
export function pngWithMetadata(): Uint8Array {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk("IHDR", [...u32be(1), ...u32be(1), 8, 6, 0, 0, 0]),
    ...pngChunk("tEXt", ascii("Comment\0taken at home")),
    ...pngChunk("eXIf", ascii("MM\0*KakitomeCam")),
    ...pngChunk("iTXt", ascii("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta>GPS</x:xmpmeta>")),
    ...pngChunk("zTXt", ascii("Author\0\0zipped-author")),
    ...pngChunk("tIME", [0x07, 0xea, 12, 7, 10, 0, 0]),
    ...pngChunk("IDAT", [0x78, 0x9c, 1, 2, 3, 4]),
    ...pngChunk("IEND", []),
  ]);
}

function riffChunk(type: string, data: number[]): number[] {
  const pad = data.length % 2 === 1 ? [0] : [];
  return [...ascii(type), ...u32le(data.length), ...data, ...pad];
}

/** VP8X の印: ICC 0x20、アルファ 0x10、EXIF 0x08、XMP 0x04、アニメーション 0x02。 */
export const VP8X_ICC = 0x20;
export const VP8X_EXIF = 0x08;
export const VP8X_XMP = 0x04;

/** EXIF と XMP を入れた WebP（拡張形式）。XMP は長さが奇数なので詰め物が入る。 */
export function webpWithMetadata(): Uint8Array {
  const vp8x = [VP8X_ICC | VP8X_EXIF | VP8X_XMP, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const body = [
    ...ascii("WEBP"),
    ...riffChunk("VP8X", vp8x),
    ...riffChunk("ICCP", ascii("icc-profile")),
    ...riffChunk("VP8 ", [1, 2, 3, 4, 5, 6]),
    ...riffChunk("EXIF", ascii("MM\0*KakitomeCam")),
    ...riffChunk("XMP ", ascii("<x:xmpmeta>GPS</x:xmpmeta>")),
  ];
  return new Uint8Array([...ascii("RIFF"), ...u32le(body.length), ...body]);
}

function subBlocks(data: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 255) {
    const part = data.slice(i, i + 255);
    out.push(part.length, ...part);
  }
  return [...out, 0];
}

/** コメント、XMP、ループの指定（NETSCAPE2.0）を入れた 2 枚のアニメーション GIF。 */
export function gifWithMetadata(): Uint8Array {
  const frame = [
    ...[0x21, 0xf9, 4, 0x04, 10, 0, 0, 0], // 表示の時間など
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0], // 画像の位置と大きさ
    2,
    ...subBlocks([0x44, 0x01]),
  ];
  return new Uint8Array([
    ...ascii("GIF89a"),
    ...[1, 0, 1, 0, 0x80, 0, 0], // 全体の色の表あり（2 色）
    ...[0, 0, 0, 255, 255, 255],
    ...[0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0],
    ...[0x21, 0xfe, ...subBlocks(ascii("taken at home"))],
    ...[0x21, 0xff, 11, ...ascii("XMP DataXMP"), ...subBlocks(ascii("<x:xmpmeta>GPS</x:xmpmeta>"))],
    ...frame,
    ...frame,
    0x3b,
  ]);
}
