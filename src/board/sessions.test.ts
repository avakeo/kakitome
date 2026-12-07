import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { boardAt, MINUTE, setNow, T0 } from "./test-helpers";

const DAY = 24 * 60 * MINUTE;

describe("セッション（T-30）", () => {
  it("AC-8-4 作ったセッションのトークンで、ログインした状態を確かめられる", async () => {
    const board = await boardAt("session-ok", T0);
    const { token, session } = await board.createSession("Mac");

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session).toMatchObject({ label: "Mac", createdAt: T0, expiresAt: T0 + 30 * DAY });
    expect(await board.authenticate(token)).toMatchObject({ id: session.id });
  });

  it("AC-8-4 ログインから 30 日の間はログインし直さなくてよく、使っても期限は延びない", async () => {
    const board = await boardAt("session-30d", T0);
    const { token } = await board.createSession("iPhone");

    await setNow(board, T0 + 30 * DAY - 1);
    expect(await board.authenticate(token)).toMatchObject({ expiresAt: T0 + 30 * DAY });

    await setNow(board, T0 + 30 * DAY);
    expect(await board.authenticate(token)).toBeNull();
  });

  it("AC-8-2 知らないトークン、形の違うトークン、無効にしたセッションのトークンは通さない", async () => {
    const board = await boardAt("session-bad", T0);
    const { token, session } = await board.createSession("Mac");

    expect(await board.authenticate("A".repeat(43))).toBeNull();
    expect(await board.authenticate("")).toBeNull();
    expect(await board.authenticate(`${token}x`)).toBeNull();

    await board.revokeSession(session.id);
    expect(await board.authenticate(token)).toBeNull();
  });

  it("生のトークンはサーバーに置かず、SHA-256 だけを置く", async () => {
    const board = await boardAt("session-hash", T0);
    const { token } = await board.createSession("Mac");
    const stored = await runInDurableObject(board, (_, state) =>
      state.storage.sql
        .exec<{ token_hash: string }>("SELECT token_hash FROM sessions")
        .toArray()
        .map((row) => row.token_hash),
    );

    expect(stored).not.toContain(token);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(stored).toEqual([hex]);
  });

  it("最後に使った時刻は、1 分に 1 回だけ更新する", async () => {
    const board = await boardAt("session-last-used", T0);
    const { token } = await board.createSession("Mac");

    await setNow(board, T0 + MINUTE - 1);
    expect(await board.authenticate(token)).toMatchObject({ lastUsedAt: T0 });

    await setNow(board, T0 + MINUTE);
    expect(await board.authenticate(token)).toMatchObject({ lastUsedAt: T0 + MINUTE });
  });
});
