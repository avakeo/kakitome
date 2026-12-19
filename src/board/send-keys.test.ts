import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createAuthenticator } from "./test-authenticator";
import {
  boardAt,
  countRows,
  expectOk,
  MINUTE,
  ORIGIN,
  setNow,
  setSetupToken,
  setupTokenFor,
  T0,
} from "./test-helpers";

const DAY = 24 * 60 * MINUTE;

type Stub = Awaited<ReturnType<typeof boardAt>>;

/** 時刻 now にパスキーで確かめ直したセッションを作り、その ID を返す。 */
async function reauthedSession(board: Stub, now = T0): Promise<string> {
  const { session } = await board.createSession("Mac");
  await runInDurableObject(board, (_, state) => {
    state.storage.sql.exec("UPDATE sessions SET reauth_at = ? WHERE id = ?", now, session.id);
  });
  return session.id;
}

async function createKey(board: Stub, sessionId: string, label = "iPhone", slot = 0) {
  return expectOk(await board.createSendKey(sessionId, { label, slot }));
}

describe("送信用の鍵（T-115）", () => {
  it("AC-16-8 名前とスロットを決めて鍵を作ると、その鍵で送る先のスロットが分かる", async () => {
    const board = await boardAt("send-key-create", T0);
    const { token, key } = await createKey(board, await reauthedSession(board), " iPhone ", 3);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key).toEqual({
      id: expect.any(String),
      label: "iPhone",
      slot: 3,
      createdAt: T0,
      lastUsedAt: null,
    });
    expect(await board.authenticateSendKey(token)).toEqual({ id: key.id, slot: 3 });
  });

  it("AC-16-8 直近 5 分以内に確かめ直していないセッションでは、鍵を作れない", async () => {
    const board = await boardAt("send-key-reauth", T0);
    const refused = { ok: false, error: "reauth-required" };
    const { session } = await board.createSession("Mac");
    expect(await board.createSendKey(session.id, { label: "a", slot: 0 })).toEqual(refused);

    const reauthed = await reauthedSession(board);
    await setNow(board, T0 + 5 * MINUTE);
    expect(await board.createSendKey(reauthed, { label: "a", slot: 0 })).toEqual(refused);
    expect(await countRows(board, "send_keys")).toBe(0);
  });

  it("AC-16-8 名前が空、またはスロットが範囲の外なら、鍵を作らない", async () => {
    const board = await boardAt("send-key-invalid", T0);
    const sessionId = await reauthedSession(board);
    expect(await board.createSendKey(sessionId, { label: "  ", slot: 0 })).toEqual({
      ok: false,
      error: "invalid-label",
    });
    for (const slot of [-1, 7, 1.5, "0"]) {
      expect(await board.createSendKey(sessionId, { label: "a", slot })).toEqual({
        ok: false,
        error: "invalid-slot",
      });
    }
    expect(await countRows(board, "send_keys")).toBe(0);
  });

  it("AC-16-8 生の鍵はサーバーに置かず、SHA-256 だけを置く", async () => {
    const board = await boardAt("send-key-hash", T0);
    const { token } = await createKey(board, await reauthedSession(board));
    const row = await runInDurableObject(board, (_, state) =>
      state.storage.sql.exec("SELECT * FROM send_keys").one(),
    );
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(row.token_hash).toBe(hex);
    expect(Object.values(row)).not.toContain(token);
  });

  it("AC-16-10 送信用の鍵はセッションとして通らず、セッションのトークンは送信用の鍵として通らない", async () => {
    const board = await boardAt("send-key-separate", T0);
    const { token } = await createKey(board, await reauthedSession(board));
    const { token: sessionToken } = await board.createSession("Mac");

    expect(await board.authenticate(token)).toBeNull();
    expect(await board.authenticate(token, "app")).toBeNull();
    expect(await board.authenticate(token, "browser")).toBeNull();
    expect(await board.authenticateSendKey(sessionToken)).toBeNull();
    expect(await board.authenticateSendKey("")).toBeNull();
    expect(await board.authenticateSendKey(`${token}x`)).toBeNull();
  });

  it("AC-16-11 鍵の名前、スロット、作った時刻、最後に使った時刻が並ぶ。鍵とハッシュは含まない", async () => {
    const board = await boardAt("send-key-list", T0);
    const sessionId = await reauthedSession(board);
    const a = await createKey(board, sessionId, "iPhone", 1);
    await setNow(board, T0 + MINUTE);
    const b = await createKey(board, sessionId, "iPad", 2);
    await board.authenticateSendKey(b.token);

    expect(await board.listSendKeys()).toEqual([
      { id: a.key.id, label: "iPhone", slot: 1, createdAt: T0, lastUsedAt: null },
      {
        id: b.key.id,
        label: "iPad",
        slot: 2,
        createdAt: T0 + MINUTE,
        lastUsedAt: T0 + MINUTE,
      },
    ]);
  });

  it("AC-16-11 最後に使った時刻は、1 分に 1 回だけ更新する", async () => {
    const board = await boardAt("send-key-last-used", T0);
    const { token } = await createKey(board, await reauthedSession(board));
    const lastUsed = async () => (await board.listSendKeys())[0]?.lastUsedAt;

    await board.authenticateSendKey(token);
    await setNow(board, T0 + MINUTE - 1);
    await board.authenticateSendKey(token);
    expect(await lastUsed()).toBe(T0);

    await setNow(board, T0 + MINUTE);
    await board.authenticateSendKey(token);
    expect(await lastUsed()).toBe(T0 + MINUTE);
  });

  it("AC-16-11 無効にした鍵はすぐ通らなくなり、一覧に出ない。ほかの鍵は残る", async () => {
    const board = await boardAt("send-key-revoke", T0);
    const sessionId = await reauthedSession(board);
    const a = await createKey(board, sessionId);
    const b = await createKey(board, sessionId);

    expect(await board.revokeSendKey(a.key.id)).toBe(true);
    expect(await board.authenticateSendKey(a.token)).toBeNull();
    expect(await board.authenticateSendKey(b.token)).not.toBeNull();
    expect((await board.listSendKeys()).map((key) => key.id)).toEqual([b.key.id]);
    expect(await board.revokeSendKey(a.key.id)).toBe(false);
    expect(await board.revokeSendKey("unknown")).toBe(false);
  });

  it("AC-16-12 送信用の鍵は 5 個まで作れる。無効にすると、また作れる", async () => {
    const board = await boardAt("send-key-limit", T0);
    const sessionId = await reauthedSession(board);
    const keys = [];
    for (let i = 0; i < 5; i++) keys.push(await createKey(board, sessionId, `鍵 ${i}`));

    expect(await board.createSendKey(sessionId, { label: "6 個目", slot: 0 })).toEqual({
      ok: false,
      error: "too-many",
    });

    await board.revokeSendKey(keys[0]?.key.id ?? "");
    await createKey(board, sessionId, "6 個目");
    expect(await board.listSendKeys()).toHaveLength(5);
  });

  it("AC-16-12 90 日使わなかった鍵は無効になる。使えば、そこから 90 日に延びる", async () => {
    const board = await boardAt("send-key-expire", T0);
    const sessionId = await reauthedSession(board);
    const used = await createKey(board, sessionId, "使う");
    const unused = await createKey(board, sessionId, "使わない");

    await setNow(board, T0 + 90 * DAY - 1);
    expect(await board.authenticateSendKey(used.token)).not.toBeNull();

    await setNow(board, T0 + 90 * DAY);
    expect(await board.authenticateSendKey(unused.token)).toBeNull();
    expect(await board.revokeSendKey(unused.key.id)).toBe(false);
    expect((await board.listSendKeys()).map((key) => key.label)).toEqual(["使う"]);

    await setNow(board, T0 + 180 * DAY - 1);
    expect(await board.authenticateSendKey(used.token)).toBeNull();
  });

  it("AC-16-12 期限が切れた鍵は、5 個の数に入れない", async () => {
    const board = await boardAt("send-key-expire-limit", T0);
    const sessionId = await reauthedSession(board);
    for (let i = 0; i < 5; i++) await createKey(board, sessionId);

    const later = T0 + 90 * DAY;
    await setNow(board, later);
    await createKey(board, await reauthedSession(board, later), "新しい鍵");
    expect((await board.listSendKeys()).map((key) => key.label)).toEqual(["新しい鍵"]);
  });

  it("AC-16-12 設定トークンで登録し直すと、送信用の鍵はすべて無効になる", async () => {
    const board = await boardAt("send-key-reset", T0);
    const { token } = await createKey(board, await reauthedSession(board));

    const setupToken = setupTokenFor("send-key");
    await setSetupToken(board, setupToken);
    const authenticator = await createAuthenticator();
    const { options } = expectOk(await board.setupOptions({ token: setupToken }));
    const response = await authenticator.register(options, ORIGIN);
    expectOk(await board.setupVerify({ token: setupToken, response, label: "Mac" }));

    expect(await board.authenticateSendKey(token)).toBeNull();
    expect(await countRows(board, "send_keys")).toBe(0);
  });
});
