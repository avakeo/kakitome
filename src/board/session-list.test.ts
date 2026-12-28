import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { boardAt, MINUTE, setNow, T0 } from "./test-helpers";

const DAY = 24 * 60 * MINUTE;

/** 時刻 T0 にパスキーで確かめ直したセッションを作る。 */
async function withReauth(board: Awaited<ReturnType<typeof boardAt>>, label: string) {
  const created = await board.createSession(label);
  // パスキーで確かめ直したのと同じ状態にする
  await runInDurableObject(board, (_, state) => {
    state.storage.sql.exec(
      "UPDATE sessions SET reauth_at = ? WHERE id = ?",
      T0,
      created.session.id,
    );
  });
  return created;
}

describe("ログイン中の端末（T-36）", () => {
  it("AC-13-1 ログイン中のセッションが、端末の名前、ログインした時刻、最後に使った時刻と、いま使っている印付きで並ぶ", async () => {
    const board = await boardAt("sessions-list", T0);
    const mac = await board.createSession("Mac / Safari");
    await setNow(board, T0 + MINUTE);
    const phone = await board.createSession("Android / Chrome");

    const list = await board.listSessions(phone.session.id);
    expect(list).toEqual([
      { id: mac.session.id, label: "Mac / Safari", createdAt: T0, lastUsedAt: T0, current: false },
      {
        id: phone.session.id,
        label: "Android / Chrome",
        createdAt: T0 + MINUTE,
        lastUsedAt: T0 + MINUTE,
        current: true,
      },
    ]);
  });

  it("AC-13-4 無効にしたセッション、期限が切れたセッションは、一覧に出ない", async () => {
    const board = await boardAt("sessions-hidden", T0);
    const old = await board.createSession("old");
    await setNow(board, T0 + 29 * DAY);
    const revoked = await board.createSession("revoked");
    const current = await board.createSession("current");
    await board.revokeSession(revoked.session.id);

    await setNow(board, T0 + 30 * DAY);
    const ids = (await board.listSessions(current.session.id)).map((s) => s.id);
    expect(ids).toEqual([current.session.id]);
    expect(ids).not.toContain(old.session.id);
  });

  it("AC-13-2 AC-13-3 確かめ直したばかりのセッションは、ほかの端末のセッションを無効にでき、その端末は使えなくなる", async () => {
    const board = await boardAt("sessions-revoke", T0);
    const me = await withReauth(board, "me");
    const other = await board.createSession("lost phone");

    expect(await board.revokeOtherSession(me.session.id, other.session.id)).toEqual({ ok: true });
    expect(await board.authenticate(other.token)).toBeNull();
    expect(await board.authenticate(me.token)).not.toBeNull();
  });

  it("AC-13-3 確かめ直していない、または 5 分を過ぎたセッションでは、ほかの端末を無効にできない", async () => {
    const board = await boardAt("sessions-revoke-reauth", T0);
    const plain = await board.createSession("plain");
    const other = await board.createSession("other");
    expect(await board.revokeOtherSession(plain.session.id, other.session.id)).toEqual({
      ok: false,
      error: "reauth-required",
    });

    const me = await withReauth(board, "me");
    await setNow(board, T0 + 5 * MINUTE);
    expect(await board.revokeOtherSession(me.session.id, other.session.id)).toEqual({
      ok: false,
      error: "reauth-required",
    });
    expect(await board.authenticate(other.token)).not.toBeNull();
  });

  it("自分自身のセッションは、確かめ直さなくても無効にできる（ログアウトと同じ）", async () => {
    const board = await boardAt("sessions-revoke-self", T0);
    const me = await board.createSession("me");
    expect(await board.revokeOtherSession(me.session.id, me.session.id)).toEqual({ ok: true });
    expect(await board.authenticate(me.token)).toBeNull();
  });

  it("ないセッション、無効にしたセッションは not-found を返す", async () => {
    const board = await boardAt("sessions-revoke-missing", T0);
    const me = await withReauth(board, "me");
    expect(await board.revokeOtherSession(me.session.id, "nope")).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});
