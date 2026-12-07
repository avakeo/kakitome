import { describe, expect, it } from "vitest";
import { jpegOrientation, stripJpeg } from "./image-meta";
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
