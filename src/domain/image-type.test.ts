import { describe, expect, it } from "vitest";
import { sniffImageType } from "./image-type";

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const bytes = (...parts: (number | number[])[]) => new Uint8Array(parts.flat());

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ascii("JFIF"));
const GIF87 = bytes(ascii("GIF87a"), 0x01, 0x00, 0x01, 0x00);
const GIF89 = bytes(ascii("GIF89a"), 0x01, 0x00, 0x01, 0x00);
const WEBP = bytes(ascii("RIFF"), 0x24, 0x00, 0x00, 0x00, ascii("WEBP"), ascii("VP8 "));

describe("画像の形式を先頭のバイトで見分ける（AC-3-4）", () => {
  it("AC-3-4 PNG・JPEG・GIF・WebP を見分ける", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(GIF87)).toBe("image/gif");
    expect(sniffImageType(GIF89)).toBe("image/gif");
    expect(sniffImageType(WEBP)).toBe("image/webp");
  });

  it("AC-3-4 SVG は、中にスクリプトを書けるので断る", () => {
    const svg = bytes(ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'));
    expect(sniffImageType(svg)).toBeNull();
    const svgWithXmlDecl = bytes(ascii('<?xml version="1.0"?><svg></svg>'));
    expect(sniffImageType(svgWithXmlDecl)).toBeNull();
  });

  it("AC-3-4 HTML は断る", () => {
    expect(sniffImageType(bytes(ascii("<!doctype html><script>x()</script>")))).toBeNull();
  });

  it("AC-3-4 名前を .png にしただけの HTML は断る（名前や File.type は見ない）", () => {
    const fakePng = new File(["<html><script>x()</script></html>"], "photo.png", {
      type: "image/png",
    });
    return fakePng.arrayBuffer().then((buffer) => {
      expect(sniffImageType(new Uint8Array(buffer))).toBeNull();
    });
  });

  it("AC-3-4 先頭が途中で切れているもの、空のものは断る", () => {
    expect(sniffImageType(PNG.slice(0, 7))).toBeNull();
    expect(sniffImageType(JPEG.slice(0, 2))).toBeNull();
    expect(sniffImageType(WEBP.slice(0, 11))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it("AC-3-4 RIFF でも WebP でないもの（WAV など）は断る", () => {
    const wav = bytes(ascii("RIFF"), 0x24, 0x00, 0x00, 0x00, ascii("WAVE"));
    expect(sniffImageType(wav)).toBeNull();
  });

  it("AC-3-4 GIF に似た別の版（GIF88a）は断る", () => {
    expect(sniffImageType(bytes(ascii("GIF88a"), 0x01, 0x00))).toBeNull();
  });
});
