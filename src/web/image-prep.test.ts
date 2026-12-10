import { describe, expect, it, vi } from "vitest";
import { gifWithMetadata, pngWithMetadata, webpWithMetadata } from "../domain/test/images";
import { containsAscii, jpegWithMetadata } from "../domain/test/jpeg";
import { prepareImage, removeMetadata, THUMB_SIDE } from "./image-prep";

const redrawn = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

describe("送る前のメタデータの除去（T-66）", () => {
  it("AC-3-9 向きが 1 の JPEG は、描き直さずに区画だけ取り除く", async () => {
    const redraw = vi.fn(async () => redrawn);
    const out = await removeMetadata(jpegWithMetadata(), "image/jpeg", { redraw });
    expect(redraw).not.toHaveBeenCalled();
    expect(containsAscii(out, "KakitomeCam")).toBe(false);
  });

  it("AC-3-10 向きが 1 以外の JPEG は、向きを画素に反映して描き直す", async () => {
    const redraw = vi.fn(async () => redrawn);
    const source = jpegWithMetadata({ orientation: 6 });
    const out = await removeMetadata(source, "image/jpeg", { redraw });
    expect(redraw).toHaveBeenCalledWith(source, "image/jpeg");
    expect(out).toBe(redrawn);
  });

  it("AC-3-9 読めない JPEG は、描き直してメタデータを残さない", async () => {
    const redraw = vi.fn(async () => redrawn);
    const out = await removeMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1]), "image/jpeg", {
      redraw,
    });
    expect(out).toBe(redrawn);
  });
});

describe("送る前のメタデータの除去（T-67）", () => {
  it("AC-3-9 PNG・WebP・GIF も、描き直さずに取り除く", async () => {
    const redraw = vi.fn(async () => redrawn);
    for (const [bytes, mime] of [
      [pngWithMetadata(), "image/png"],
      [webpWithMetadata(), "image/webp"],
      [gifWithMetadata(), "image/gif"],
    ] as const) {
      const out = await removeMetadata(bytes, mime, { redraw });
      expect(containsAscii(out, "xmpmeta") || containsAscii(out, "taken at home"), mime).toBe(
        false,
      );
    }
    expect(redraw).not.toHaveBeenCalled();
  });

  it("AC-3-9 読めない PNG は、描き直してメタデータを残さない", async () => {
    const redraw = vi.fn(async () => redrawn);
    expect(await removeMetadata(pngWithMetadata().slice(0, 20), "image/png", { redraw })).toBe(
      redrawn,
    );
  });
});

describe("上限を超えたときの圧縮と縮小版（T-68）", () => {
  const MIB = 1024 * 1024;
  const png = pngWithMetadata();

  /** 2 MiB の JPEG。画素のデータの後ろを 0 で埋める（取り除いても小さくならない）。 */
  function bigJpeg() {
    const big = new Uint8Array(2 * MIB);
    big.set(jpegWithMetadata());
    return big;
  }

  /** 品質に比例した大きさの画像を返す、偽の描き直し。 */
  function fakeDeps(options: { bytesAt: (quality: number) => number; webp?: boolean }) {
    const encode = vi.fn(
      async (
        _source: Uint8Array,
        _mime: string,
        out: { mime: string; quality?: number; maxSide?: number },
      ) => {
        const mime = out.mime === "image/webp" && options.webp === false ? "image/png" : out.mime;
        const size = out.maxSide === THUMB_SIDE ? 1000 : options.bytesAt(out.quality ?? 1);
        return { bytes: new Uint8Array(size), mime };
      },
    );
    return { redraw: vi.fn(async () => redrawn), encode };
  }

  it("AC-3-5 上限以下の画像は、メタデータを取り除いただけで送る", async () => {
    const deps = fakeDeps({ bytesAt: () => 1 });
    const result = await prepareImage(png, MIB, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.original.mime).toBe("image/png");
    expect(containsAscii(result.original.bytes, "taken at home")).toBe(false);
    expect(result.original.bytes.length).toBeLessThan(png.length);
  });

  it("AC-3-8 上限を超える画像は、品質を下げながら WebP にして上限以下にする", async () => {
    const big = bigJpeg();
    const deps = fakeDeps({ bytesAt: (q) => Math.round(q * 1.5 * MIB) });
    const result = await prepareImage(big, MIB, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.original.mime).toBe("image/webp");
    expect(result.original.bytes.length).toBeLessThanOrEqual(MIB);
  });

  it("AC-3-8 WebP に書き出せないブラウザでは JPEG にする", async () => {
    const big = bigJpeg();
    const deps = fakeDeps({ bytesAt: (q) => Math.round(q * MIB), webp: false });
    const result = await prepareImage(big, MIB, deps);
    expect(result.ok && result.original.mime).toBe("image/jpeg");
  });

  it("AC-3-8 圧縮しても上限以下にできないときは、too-large を返す", async () => {
    const big = bigJpeg();
    const result = await prepareImage(big, MIB, fakeDeps({ bytesAt: () => 2 * MIB }));
    expect(result).toEqual({ ok: false, reason: "too-large" });
  });

  it("AC-10-3 長い辺 480px の縮小版を作る", async () => {
    const deps = fakeDeps({ bytesAt: () => 1 });
    const result = await prepareImage(png, MIB, deps);
    expect(deps.encode).toHaveBeenCalledWith(
      expect.anything(),
      "image/png",
      expect.objectContaining({ mime: "image/webp", maxSide: 480 }),
    );
    expect(result.ok && result.thumb.bytes.length).toBe(1000);
  });

  it("対応していない形式は unsupported を返す", async () => {
    const result = await prepareImage(
      new TextEncoder().encode("<svg/>"),
      MIB,
      fakeDeps({ bytesAt: () => 1 }),
    );
    expect(result).toEqual({ ok: false, reason: "unsupported" });
  });
});
