import { vi } from "vitest";
import type { ItemView } from "../../domain/changes";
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
    ...overrides,
  };
}
