import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { hashRecoveryCode } from "./recovery";
import { createAuthenticator } from "./test-authenticator";
import {
  boardAt,
  expectOk,
  MINUTE,
  ORIGIN,
  SETUP_TOKEN,
  setNow,
  setSetupToken,
  T0,
} from "./test-helpers";

async function setUp(name: string) {
  const board = await boardAt(name, T0);
  await setSetupToken(board, SETUP_TOKEN);
  const authenticator = await createAuthenticator();
  const creation = expectOk(await board.setupOptions({ token: SETUP_TOKEN }));
  const response = await authenticator.register(creation.options, ORIGIN);
  const setup = expectOk(await board.setupVerify({ token: SETUP_TOKEN, response, label: "Mac" }));
  return { board, setup };
}

describe("回復コードでログインする（T-34）", () => {
  it("AC-8-11 回復コードでログインでき、ログインした直後は確かめ直した状態になる", async () => {
    const { board, setup } = await setUp("recovery-login");
    await setNow(board, T0 + MINUTE);
    const code = setup.recoveryCodes[0] ?? "";

    const result = expectOk(await board.recoveryLogin({ code, label: "新しい端末" }));
    expect(result.session).toMatchObject({ label: "新しい端末", reauthAt: T0 + MINUTE });
    expect(await board.authenticate(result.token)).not.toBeNull();
  });

  it("AC-8-11 使った回復コードは二度と使えない", async () => {
    const { board, setup } = await setUp("recovery-once");
    const code = setup.recoveryCodes[0] ?? "";
    expectOk(await board.recoveryLogin({ code, label: "a" }));

    expect(await board.recoveryLogin({ code, label: "a" })).toEqual({
      ok: false,
      error: "invalid-code",
    });
    expectOk(await board.recoveryLogin({ code: setup.recoveryCodes[1] ?? "", label: "a" }));
  });

  it("AC-8-11 小文字や区切りのない形で入れても、同じ回復コードとみなす", async () => {
    const { board, setup } = await setUp("recovery-normalize");
    const code = (setup.recoveryCodes[0] ?? "").replaceAll("-", "").toLowerCase();
    expectOk(await board.recoveryLogin({ code, label: "a" }));
  });

  it("AC-8-12 回復コードの失敗も数え、5 回続けて失敗したら正しい回復コードも受け付けない", async () => {
    const { board, setup } = await setUp("recovery-lock");
    for (let i = 0; i < 5; i++) {
      expect(await board.recoveryLogin({ code: "0000-0000-0000", label: "a" })).toEqual({
        ok: false,
        error: "invalid-code",
      });
    }
    expect(
      await board.recoveryLogin({ code: setup.recoveryCodes[0] ?? "", label: "a" }),
    ).toMatchObject({ ok: false, error: "locked" });
  });

  it("AC-8-12 同時に 10 件送っても、5 回を超えて試せない", async () => {
    const { board } = await setUp("recovery-concurrent");
    const results = await Promise.all(
      Array.from({ length: 10 }, () => board.recoveryLogin({ code: "0000-0000-0000", label: "a" })),
    );
    const errors = results.map((r) => (r.ok ? "ok" : r.error));
    expect(errors.filter((e) => e === "invalid-code")).toHaveLength(5);
    expect(errors.filter((e) => e === "locked")).toHaveLength(5);
  });
});

describe("回復コードを作り直す（T-34）", () => {
  it("AC-8-13 直近 5 分以内に確かめ直したセッションで作り直せ、前の回復コードはすべて無効になる", async () => {
    const { board, setup } = await setUp("recovery-regenerate");
    await setNow(board, T0 + 5 * MINUTE - 1);

    const result = expectOk(await board.regenerateRecoveryCodes(setup.session.id));
    expect(result.recoveryCodes).toHaveLength(10);
    // 5 回続けて失敗すると締め出すので、前の回復コードは 4 つだけ試す
    for (const old of setup.recoveryCodes.slice(0, 4)) {
      expect(await board.recoveryLogin({ code: old, label: "a" })).toMatchObject({
        ok: false,
        error: "invalid-code",
      });
    }
    const stored = await runInDurableObject(board, (_, state) =>
      state.storage.sql
        .exec<{ code_hash: string }>("SELECT code_hash FROM recovery_codes")
        .toArray()
        .map((row) => row.code_hash),
    );
    const oldHashes = await Promise.all(setup.recoveryCodes.map(hashRecoveryCode));
    expect(stored).toHaveLength(10);
    expect(stored.filter((hash) => oldHashes.includes(hash))).toEqual([]);
    expectOk(await board.recoveryLogin({ code: result.recoveryCodes[0] ?? "", label: "a" }));
  });

  it("AC-8-13 確かめ直してから 5 分を過ぎたセッションでは作り直せない", async () => {
    const { board, setup } = await setUp("recovery-regenerate-late");
    await setNow(board, T0 + 5 * MINUTE);
    expect(await board.regenerateRecoveryCodes(setup.session.id)).toEqual({
      ok: false,
      error: "reauth-required",
    });
  });

  it("AC-8-13 確かめ直していないセッションでは作り直せない", async () => {
    const { board } = await setUp("recovery-regenerate-none");
    const { session } = await board.createSession("iPhone");
    expect(await board.regenerateRecoveryCodes(session.id)).toEqual({
      ok: false,
      error: "reauth-required",
    });
  });
});
