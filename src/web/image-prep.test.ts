import { describe, expect, it, vi } from "vitest";
import { gifWithMetadata, pngWithMetadata, webpWithMetadata } from "../domain/test/images";
import { containsAscii, jpegWithMetadata } from "../domain/test/jpeg";
import { removeMetadata } from "./image-prep";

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
