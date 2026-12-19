import { vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../domain/validation";
import type { Account, PasskeyView, SendKeyView, SessionView } from "../account";
import { NOW } from "./items";

/** 画面のテストで使う Account。中に一覧を持ち、操作に合わせて変える。 */
export function fakeAccount(overrides: Partial<Account> = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS };
  let passkeys: PasskeyView[] = [
    { id: "pk1", label: "Mac の Chrome", createdAt: NOW - 86_400_000, lastUsedAt: NOW - 60_000 },
    { id: "pk2", label: "iPhone の Safari", createdAt: NOW - 3_600_000, lastUsedAt: null },
  ];
  let sessions: SessionView[] = [
    {
      id: "s1",
      label: "Mac の Chrome",
      createdAt: NOW - 86_400_000,
      lastUsedAt: NOW - 60_000,
      current: true,
    },
    {
      id: "s2",
      label: "Android の Chrome",
      createdAt: NOW - 7_200_000,
      lastUsedAt: NOW - 600_000,
      current: false,
    },
  ];
  let sendKeys: SendKeyView[] = [
    {
      id: "k1",
      label: "iPhone",
      slot: 1,
      createdAt: NOW - 86_400_000,
      lastUsedAt: NOW - 60_000,
    },
    { id: "k2", label: "古い iPhone", slot: 0, createdAt: NOW - 3_600_000, lastUsedAt: null },
  ];
  const ok = <T>(value: T) => ({ ok: true as const, value });
  const account: Account = {
    getSettings: vi.fn(async () => ok(settings)),
    putSettings: vi.fn(async (next: Settings) => {
      settings = next;
      return ok(settings);
    }),
    listPasskeys: vi.fn(async () => ok(passkeys)),
    addPasskey: vi.fn(async () => {
      passkeys = [
        ...passkeys,
        { id: "pk3", label: "新しい端末", createdAt: NOW, lastUsedAt: null },
      ];
      return ok(undefined);
    }),
    deletePasskey: vi.fn(async (id: string) => {
      passkeys = passkeys.filter((p) => p.id !== id);
      return ok(undefined);
    }),
    regenerateRecoveryCodes: vi.fn(async () =>
      ok({ recoveryCodes: Array.from({ length: 10 }, (_, i) => `NEW${i}-AAAA-BBBB`) }),
    ),
    listSessions: vi.fn(async () => ok(sessions)),
    revokeSession: vi.fn(async (id: string) => {
      sessions = sessions.filter((s) => s.id !== id);
      return ok(undefined);
    }),
    listSendKeys: vi.fn(async () => ok(sendKeys)),
    createSendKey: vi.fn(async (input: { label: string; slot: number }) => {
      const key = { id: "k3", ...input, createdAt: NOW, lastUsedAt: null };
      sendKeys = [...sendKeys, key];
      return ok({ token: "k".repeat(43), key });
    }),
    revokeSendKey: vi.fn(async (id: string) => {
      sendKeys = sendKeys.filter((k) => k.id !== id);
      return ok(undefined);
    }),
    reauth: vi.fn(async () => ({ ok: true as const })),
    logout: vi.fn(async () => ok(undefined)),
    ...overrides,
  };
  return account;
}

/** 1 回目だけ「確かめ直しが要る」（403）を返す操作。 */
export function reauthFirst<T>(value: T) {
  return vi
    .fn()
    .mockResolvedValueOnce({ ok: false, problem: { status: 403, title: "確かめ直してください" } })
    .mockResolvedValue({ ok: true, value });
}
