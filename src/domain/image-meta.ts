/**
 * 画像のメタデータ（撮影した場所、機器、日時など）を取り除く（spec.md AC-3-9、design.md 6 章）。
 * 画素のデータは触らないので、画質は落ちない。形が読めないときは null を返し、呼ぶ側で描き直す。
 */

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;

/** 残す区画。これ以外の APPn（EXIF、XMP、IPTC など）と COM は取り除く。 */
function keepJpegSegment(marker: number, payload: Uint8Array): boolean {
  if (marker === 0xfe) return false; // COM
  if (marker < 0xe0 || marker > 0xef) return true; // APPn でない区画（DQT、SOF、DHT など）
  if (marker === 0xe0) return startsWith(payload, "JFIF\0"); // JFIF の基本情報
  if (marker === 0xe2) return startsWith(payload, "ICC_PROFILE\0"); // 色の情報
  if (marker === 0xee) return startsWith(payload, "Adobe"); // 色の変換の印
  return false;
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

type Segment = { marker: number; start: number; payload: Uint8Array };

/** SOS の手前までの区画を読む。最後の要素は SOS。読めなければ null。 */
function readJpegSegments(bytes: Uint8Array): Segment[] | null {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const segments: Segment[] = [];
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1; // 詰め物の 0xFF
      continue;
    }
    if (marker === EOI) return null;
    const length = ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    if (length < 2 || i + 2 + length > bytes.length) return null;
    segments.push({ marker, start: i, payload: bytes.subarray(i + 4, i + 2 + length) });
    if (marker === SOS) return segments;
    i += 2 + length;
  }
  return null;
}

/** JPEG から EXIF、XMP、IPTC、コメントなどの区画を取り除く。JPEG として読めなければ null。 */
export function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  const segments = readJpegSegments(bytes);
  if (segments === null) return null;
  const sos = segments[segments.length - 1] as Segment;
  const parts: Uint8Array[] = [new Uint8Array([0xff, SOI])];
  for (const segment of segments.slice(0, -1)) {
    if (keepJpegSegment(segment.marker, segment.payload)) {
      parts.push(bytes.subarray(segment.start, segment.start + 4 + segment.payload.length));
    }
  }
  parts.push(bytes.subarray(sos.start));
  return concat(parts);
}

/** EXIF の向き（1〜8）。EXIF がない、または読めなければ 1。 */
export function jpegOrientation(bytes: Uint8Array): number {
  const segments = readJpegSegments(bytes);
  if (segments === null) return 1;
  for (const segment of segments) {
    if (segment.marker !== 0xe1 || !startsWith(segment.payload, "Exif\0\0")) continue;
    const value = tiffOrientation(segment.payload.subarray(6));
    if (value !== null) return value;
  }
  return 1;
}

function tiffOrientation(tiff: Uint8Array): number | null {
  const little = startsWith(tiff, "II");
  if (!little && !startsWith(tiff, "MM")) return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const u16 = (at: number) => (at + 2 <= tiff.length ? view.getUint16(at, little) : null);
  const u32 = (at: number) => (at + 4 <= tiff.length ? view.getUint32(at, little) : null);
  const ifd = u32(4);
  if (ifd === null) return null;
  const count = u16(ifd);
  if (count === null) return null;
  for (let n = 0; n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (u16(entry) !== 0x0112) continue;
    const value = u16(entry + 8);
    return value !== null && value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
