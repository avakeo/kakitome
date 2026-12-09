import { describe, expect, it } from "vitest";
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

type Stub = Awaited<ReturnType<typeof boardAt>>;
type Authenticator = Awaited<ReturnType<typeof createAuthenticator>>;

async function setUp(name: string, options: Parameters<typeof createAuthenticator>[0] = {}) {
  const board = await boardAt(name, T0);
  await setSetupToken(board, SETUP_TOKEN);
  const authenticator = await createAuthenticator(options);
  const creation = expectOk(await board.setupOptions({ token: SETUP_TOKEN }));
  const response = await authenticator.register(creation.options, ORIGIN);
  expectOk(await board.setupVerify({ token: SETUP_TOKEN, response, label: "Mac" }));
  return { board, authenticator };
}

async function login(board: Stub, authenticator: Authenticator, origin = ORIGIN) {
  const request = expectOk(await board.loginOptions());
  const response = await authenticator.authenticate(request.options, origin);
  return board.loginVerify({ response, label: "iPhone" });
}

describe("パスキーでログインする（T-33）", () => {
  it("AC-8-5 登録したパスキーでログインでき、セッションができる", async () => {
    const { board, authenticator } = await setUp("login-ok");
    const result = expectOk(await login(board, authenticator));

    expect(result.session).toMatchObject({ label: "iPhone", reauthAt: T0 });
    expect(await board.authenticate(result.token)).toMatchObject({ id: result.session.id });
  });

  it("AC-8-5 ログインのオプションは、指紋・顔・PIN を必須にし、パスキーを選ぶだけで入れる形にする", async () => {
    const { board } = await setUp("login-options");
    const request = expectOk(await board.loginOptions());
    expect(request.options).toMatchObject({ rpId: "localhost", userVerification: "required" });
    expect(request.options.allowCredentials ?? []).toEqual([]);
  });

  it("AC-8-5 登録していないパスキー、別のオリジンの応答、確かめていない応答ではログインできない", async () => {
    const { board, authenticator } = await setUp("login-bad");
    const failed = { ok: false, error: "verification-failed" };

    expect(await login(board, await createAuthenticator())).toEqual(failed);
    expect(await login(board, authenticator, "https://evil.example")).toEqual(failed);
    authenticator.setUserVerified(false);
    expect(await login(board, authenticator)).toEqual(failed);
  });

  it("counter が増えていない応答は断り、0 のままのもの（同期されるパスキー）は許す", async () => {
    const counting = await setUp("login-counter", { countUp: true });
    expectOk(await login(counting.board, counting.authenticator));
    counting.authenticator.rewind();
    expect(await login(counting.board, counting.authenticator)).toEqual({
      ok: false,
      error: "verification-failed",
    });

    const synced = await setUp("login-counter-zero");
    expectOk(await login(synced.board, synced.authenticator));
    expectOk(await login(synced.board, synced.authenticator));
  });

  it("チャレンジは 1 回しか使えない", async () => {
    const { board, authenticator } = await setUp("login-replay");
    const request = expectOk(await board.loginOptions());
    const response = await authenticator.authenticate(request.options, ORIGIN);
    expectOk(await board.loginVerify({ response, label: "a" }));
    expect(await board.loginVerify({ response, label: "a" })).toEqual({
      ok: false,
      error: "invalid-challenge",
    });
  });
});

describe("ログインの失敗の数え方（T-33）", () => {
  it("AC-8-12 5 回続けて失敗したとき、15 分間はログインを受け付けない", async () => {
    const { board, authenticator } = await setUp("throttle-lock");
    for (let i = 0; i < 5; i++) {
      expect((await login(board, authenticator, "https://evil.example")).ok).toBe(false);
    }

    expect(await login(board, authenticator)).toEqual({
      ok: false,
      error: "locked",
      retryAt: T0 + 15 * MINUTE,
    });

    await setNow(board, T0 + 15 * MINUTE);
    expectOk(await login(board, authenticator));
  });

  it("AC-8-12 成功したら、失敗の数を 0 に戻す", async () => {
    const { board, authenticator } = await setUp("throttle-reset");
    for (let i = 0; i < 4; i++) await login(board, authenticator, "https://evil.example");
    expectOk(await login(board, authenticator));
    for (let i = 0; i < 4; i++) await login(board, authenticator, "https://evil.example");
    expectOk(await login(board, authenticator));
  });

  it("AC-8-12 同時に 10 件送っても、5 回を超えて試せない", async () => {
    const { board, authenticator } = await setUp("throttle-concurrent");
    const responses = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const request = expectOk(await board.loginOptions());
        return authenticator.authenticate(request.options, "https://evil.example");
      }),
    );

    const results = await Promise.all(
      responses.map((response) => board.loginVerify({ response, label: "x" })),
    );
    const errors = results.map((r) => (r.ok ? "ok" : r.error));
    expect(errors.filter((e) => e === "verification-failed")).toHaveLength(5);
    expect(errors.filter((e) => e === "locked")).toHaveLength(5);
  });

  it("AC-8-12 設定トークンの失敗も合わせて数える", async () => {
    const { board, authenticator } = await setUp("throttle-setup");
    for (let i = 0; i < 5; i++) {
      expect(await board.setupOptions({ token: "wrong" })).toEqual({
        ok: false,
        error: "invalid-token",
      });
    }
    expect(await login(board, authenticator)).toMatchObject({ ok: false, error: "locked" });
  });
});
