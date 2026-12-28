import { describe, expect, it } from "vitest";
import { jpegOrientation, stripGif, stripJpeg, stripPng, stripWebp } from "./image-meta";
import {
  gifWithMetadata,
  pngWithMetadata,
  VP8X_EXIF,
  VP8X_ICC,
  VP8X_XMP,
  webpWithMetadata,
} from "./test/images";
import { containsAscii, jpegWithMetadata } from "./test/jpeg";

describe("JPEG のメタデータ（T-66）", () => {
  it("AC-3-9 位置情報、機器名、XMP、IPTC、コメントを取り除く", () => {
    const stripped = stripJpeg(jpegWithMetadata());
    expect(stripped).not.toBeNull();
    const out = stripped as Uint8Array;
    for (const text of ["Exif", "KakitomeCam", "xmpmeta", "IPTC-city", "taken at home"]) {
      expect(containsAscii(out, text), text).toBe(false);
    }
  });

  it("AC-3-9 画素のデータと、表示に要る区画はそのまま残す", () => {
    const original = jpegWithMetadata();
    const out = stripJpeg(original) as Uint8Array;
    expect(Array.from(out.slice(0, 2))).toEqual([0xff, 0xd8]);
    expect(containsAscii(out, "JFIF")).toBe(true);
    // SOS から最後までは同じ
    const sos = (bytes: Uint8Array) => {
      for (let i = 0; i < bytes.length - 1; i++)
        if (bytes[i] === 0xff && bytes[i + 1] === 0xda) return i;
      return -1;
    };
    expect(Array.from(out.slice(sos(out)))).toEqual(Array.from(original.slice(sos(original))));
  });

  it("JPEG でないバイト列や、途中で切れた JPEG は null を返す", () => {
    expect(stripJpeg(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(stripJpeg(jpegWithMetadata().slice(0, 30))).toBeNull();
  });

  it("AC-3-10 EXIF の向きを読む。EXIF がなければ 1", () => {
    expect(jpegOrientation(jpegWithMetadata({ orientation: 6 }))).toBe(6);
    expect(jpegOrientation(jpegWithMetadata())).toBe(1);
    expect(jpegOrientation(stripJpeg(jpegWithMetadata({ orientation: 6 })) as Uint8Array)).toBe(1);
  });
});

describe("PNG・WebP・GIF のメタデータ（T-67）", () => {
  it("AC-3-9 PNG の eXIf、tEXt、iTXt、zTXt、tIME を取り除き、画素のチャンクは残す", () => {
    const out = stripPng(pngWithMetadata()) as Uint8Array;
    for (const text of ["eXIf", "tEXt", "iTXt", "zTXt", "tIME", "taken at home", "KakitomeCam"]) {
      expect(containsAscii(out, text), text).toBe(false);
    }
    for (const text of ["IHDR", "IDAT", "IEND"]) expect(containsAscii(out, text), text).toBe(true);
  });

  it("AC-3-9 WebP の EXIF、XMP を取り除き、VP8X の印と全体の大きさを直す", () => {
    const out = stripWebp(webpWithMetadata()) as Uint8Array;
    for (const text of ["EXIF", "XMP ", "KakitomeCam", "xmpmeta"]) {
      expect(containsAscii(out, text), text).toBe(false);
    }
    expect(containsAscii(out, "VP8 ")).toBe(true);
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    expect(view.getUint32(4, true)).toBe(out.length - 8);
    const flags = out[20] ?? 0;
    expect(flags & (VP8X_EXIF | VP8X_XMP)).toBe(0);
    expect(flags & VP8X_ICC).toBe(VP8X_ICC);
  });

  it("AC-3-9 GIF のコメントと XMP を取り除き、ループの指定（NETSCAPE2.0）と 2 枚の画像は残す", () => {
    const original = gifWithMetadata();
    const out = stripGif(original) as Uint8Array;
    expect(containsAscii(out, "taken at home")).toBe(false);
    expect(containsAscii(out, "XMP DataXMP")).toBe(false);
    expect(containsAscii(out, "NETSCAPE2.0")).toBe(true);
    expect(out.filter((b) => b === 0x2c).length).toBe(original.filter((b) => b === 0x2c).length);
    expect(out[out.length - 1]).toBe(0x3b);
  });

  it("形が読めないものは null を返す", () => {
    expect(stripPng(pngWithMetadata().slice(0, 20))).toBeNull();
    expect(stripWebp(webpWithMetadata().slice(0, 25))).toBeNull();
    expect(stripGif(gifWithMetadata().slice(0, 30))).toBeNull();
  });
});
