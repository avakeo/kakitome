import { vi } from "vitest";
import type { ItemView } from "../../domain/changes";
import { DEFAULT_SETTINGS } from "../../domain/validation";
import type { Api } from "../api";
import { NOW, textItem } from "./items";

/** 画面のテストで使う Api。送られたものから項目を作って返す。 */
export function fakeApi(overrides: Partial<Api> = {}): Api {
  let seq = 100;
  return {
    addText: vi.fn(async (input) => {
      seq += 1;
      const item: ItemView = textItem({
        id: input.id,
        slot: input.slot,
        body: input.body,
        lifetime: input.lifetime ?? "24h",
        createdAt: NOW + seq,
        seq,
      });
      return { ok: true as const, value: item };
    }),
    updateText: vi.fn(async (id: string, body: string) => {
      seq += 1;
      return { ok: true as const, value: textItem({ id, body, seq }) };
    }),
    deleteItem: vi.fn(async () => ({ ok: true as const, value: undefined })),
    restoreItem: vi.fn(async (id: string) => {
      seq += 1;
      return { ok: true as const, value: textItem({ id, body: "戻った", seq }) };
    }),
    consumeItem: vi.fn(async () => ({ ok: true as const, value: { consumed: true } })),
    addImage: vi.fn(async (input) => {
      seq += 1;
      const item: ItemView = textItem({
        id: input.id,
        slot: input.slot,
        kind: "image",
        body: null,
        imageMime: input.original.mime,
        imageBytes: input.original.bytes.length,
        createdAt: NOW + seq,
        seq,
      });
      return { ok: true as const, value: item };
    }),
    getImage: vi.fn(async () => ({
      ok: true as const,
      value: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" }),
    })),
    getSettings: vi.fn(async () => ({ ok: true as const, value: DEFAULT_SETTINGS })),
    ...overrides,
  };
}
