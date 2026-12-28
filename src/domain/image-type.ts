/**
 * 画像の形式を、先頭のバイト（マジックナンバー）だけで見分ける（spec.md AC-3-4、design.md 6 章）。
 * 拡張子、File.type、Content-Type は利用者が自由に変えられるので見ない。
 * SVG は中にスクリプトを書けるので、受け付ける形式に入れない。
 */

export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** 受け付ける画像の形式（AC-3-4）。SVG は中にスクリプトを書けるので入れない。 */
export const IMAGE_MIMES: readonly ImageMime[] = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];

/** 見分けるのに要る先頭のバイト数。サーバーは受け取りの最初にこれだけ読めば足りる。 */
export const SNIFF_BYTES = 12;

type Signature = { mime: ImageMime; parts: { offset: number; bytes: readonly number[] }[] };

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const SIGNATURES: readonly Signature[] = [
  {
    mime: "image/png",
    parts: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  },
  { mime: "image/jpeg", parts: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] },
  { mime: "image/gif", parts: [{ offset: 0, bytes: ascii("GIF87a") }] },
  { mime: "image/gif", parts: [{ offset: 0, bytes: ascii("GIF89a") }] },
  {
    mime: "image/webp",
    // RIFF の 4 バイトの後ろに大きさが 4 バイト入り、その後ろに WEBP が来る
    parts: [
      { offset: 0, bytes: ascii("RIFF") },
      { offset: 8, bytes: ascii("WEBP") },
    ],
  },
];

function matchesAt(head: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (head.length < offset + expected.length) return false;
  return expected.every((byte, i) => head[offset + i] === byte);
}

/** 受け付ける形式ならその MIME タイプを、そうでなければ null を返す。 */
export function sniffImageType(head: Uint8Array): ImageMime | null {
  for (const { mime, parts } of SIGNATURES) {
    if (parts.every(({ offset, bytes }) => matchesAt(head, offset, bytes))) return mime;
  }
  return null;
}
