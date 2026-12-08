import { vi } from "vitest";
import type { ImageDeps } from "../image-prep";

/** 画面のテストで使う ImageDeps。Canvas を使わず、小さな WebP のふりをしたバイト列を返す。 */
export function fakeImageDeps(): ImageDeps {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  return {
    redraw: vi.fn(async (bytes: Uint8Array) => bytes),
    encode: vi.fn(async () => ({ bytes: webp, mime: "image/webp" })),
  };
}
