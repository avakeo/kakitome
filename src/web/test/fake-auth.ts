import { vi } from "vitest";
import type { Auth } from "../auth";

/** 画面のテストで使う Auth。既定では、ログインしていない状態から始まり、どの操作も通る。 */
export function fakeAuth(overrides: Partial<Auth> = {}): Auth {
  return {
    session: vi.fn(async () => "out" as const),
    login: vi.fn(async () => ({ ok: true as const })),
    recover: vi.fn(async () => ({ ok: true as const })),
    setup: vi.fn(async () => ({
      ok: true as const,
      recoveryCodes: Array.from(
        { length: 10 },
        (_, i) => `CODE-${String(i).padStart(4, "0")}-AAAA`,
      ),
    })),
    ...overrides,
  };
}
