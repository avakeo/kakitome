import type { ItemView } from "../../domain/changes";

const BASE = Date.UTC(2030, 0, 7, 12, 0, 0);

/** 画面のテストで使う項目。 */
export function textItem(overrides: Partial<ItemView> = {}): ItemView {
  const createdAt = overrides.createdAt ?? BASE;
  return {
    id: overrides.id ?? `01J${String(createdAt).padStart(23, "0")}`,
    slot: 0,
    kind: "text",
    body: "本文",
    imageMime: null,
    imageBytes: null,
    encryption: "none",
    lifetime: "24h",
    expiresAt: createdAt + 24 * 60 * 60 * 1000,
    createdAt,
    updatedAt: createdAt,
    seq: 1,
    ...overrides,
  };
}

export const NOW = BASE;
