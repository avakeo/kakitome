/**
 * テスト用の JPEG を組み立てる。画素のデータは本物ではないが、区画（セグメント）の並びは本物と同じ。
 * 位置情報（GPS）、機器名、向きを入れた EXIF を作れる。
 */

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

/** ビッグエンディアン（MM）の TIFF を作る。IFD0 に機器名と向き、GPS の IFD に緯度を入れる。 */
function exif(orientation: number): number[] {
  const u16 = (n: number) => [n >> 8, n & 0xff];
  const u32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  const make = ascii("KakitomeCam\0"); // 12 バイト
  // TIFF の先頭からの位置: ヘッダー 8、IFD0 は 2 + 3*12 + 4 = 42 バイト
  const ifd0 = 8;
  const makeAt = ifd0 + 42;
  const gpsAt = makeAt + make.length;
  const entry = (tag: number, type: number, count: number, value: number[]) => [
    ...u16(tag),
    ...u16(type),
    ...u32(count),
    ...value,
  ];
  const tiff = [
    ...ascii("MM"),
    ...u16(42),
    ...u32(ifd0),
    ...u16(3),
    ...entry(0x010f, 2, make.length, u32(makeAt)), // Make
    ...entry(0x0112, 3, 1, [...u16(orientation), 0, 0]), // Orientation
    ...entry(0x8825, 4, 1, u32(gpsAt)), // GPS の IFD
    ...u32(0),
    ...make,
    // GPS の IFD: 緯度の向き N だけ入れる
    ...u16(1),
    ...entry(0x0001, 2, 2, [...ascii("N\0"), 0, 0]),
    ...u32(0),
  ];
  return [...ascii("Exif\0\0"), ...tiff];
}

export type JpegOptions = { orientation?: number; withComment?: boolean };

/** EXIF（機器名、向き、GPS）、XMP、IPTC、コメント入りの JPEG。 */
export function jpegWithMetadata(options: JpegOptions = {}): Uint8Array {
  const bytes = [
    0xff,
    0xd8,
    ...segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...segment(0xe1, exif(options.orientation ?? 1)),
    ...segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS</x:xmpmeta>")),
    ...segment(0xed, ascii("Photoshop 3.0\0IPTC-city")),
    ...(options.withComment === false ? [] : segment(0xfe, ascii("taken at home"))),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(0xc0, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]),
    ...segment(0xc4, [0, ...new Array(16).fill(0)]),
    ...segment(0xda, [1, 1, 0, 0, 0x3f, 0]),
    // 画素のデータ。0xFF の後ろの 0x00 は区画の印ではない
    0x12,
    0x34,
    0xff,
    0x00,
    0x56,
    0xff,
    0xd9,
  ];
  return new Uint8Array(bytes);
}

/** バイト列に、その文字列が含まれるか。 */
export function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = ascii(text);
  outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}
