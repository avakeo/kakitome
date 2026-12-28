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

async function setUp(name: string) {
  const board = await boardAt(name, T0);
  await setSetupToken(board, SETUP_TOKEN);
  const authenticator = await createAuthenticator();
  const creation = expectOk(await board.setupOptions({ token: SETUP_TOKEN }));
  const response = await authenticator.register(creation.options, ORIGIN);
  const setup = expectOk(await board.setupVerify({ token: SETUP_TOKEN, response, label: "Mac" }));
  return { board, authenticator, sessionId: setup.session.id };
}

async function addPasskey(board: Stub, sessionId: string, label = "iPhone") {
  const authenticator = await createAuthenticator();
  const options = await board.addPasskeyOptions(sessionId);
  if (!options.ok) return { authenticator, result: options };
  const response = await authenticator.register(options.options, ORIGIN);
  return { authenticator, result: await board.addPasskeyVerify({ sessionId, response, label }) };
}

async function reauth(board: Stub, sessionId: string, authenticator: Authenticator) {
  const request = expectOk(await board.reauthOptions());
  const response = await authenticator.authenticate(request.options, ORIGIN);
  return board.reauthVerify({ sessionId, response });
}

describe("確かめ直し（T-35）", () => {
  it("AC-8-8 パスキーで確かめ直すと、そのセッションの確かめ直した時刻が今になる", async () => {
    const { board, authenticator } = await setUp("reauth-ok");
    const { token, session } = await board.createSession("iPhone");
    expect(session.reauthAt).toBeNull();

    await setNow(board, T0 + 10 * MINUTE);
    expect(await reauth(board, session.id, authenticator)).toEqual({ ok: true });
    expect(await board.authenticate(token)).toMatchObject({ reauthAt: T0 + 10 * MINUTE });
  });

  it("AC-8-8 登録していないパスキーや、別のオリジンの応答では確かめ直せない", async () => {
    const { board, authenticator, sessionId } = await setUp("reauth-bad");
    expect(await reauth(board, sessionId, await createAuthenticator())).toEqual({
      ok: false,
      error: "verification-failed",
    });
    const request = expectOk(await board.reauthOptions());
    const response = await authenticator.authenticate(request.options, "https://evil.example");
    expect(await board.reauthVerify({ sessionId, response })).toEqual({
      ok: false,
      error: "verification-failed",
    });
  });
});

describe("パスキーの追加と削除（T-35）", () => {
  it("AC-8-8 パスキーは複数登録でき、足したパスキーでもログインできる", async () => {
    const { board, sessionId } = await setUp("passkey-add");
    const { authenticator, result } = await addPasskey(board, sessionId);
    expect(result).toEqual({ ok: true });

    const list = await board.listPasskeys();
    expect(list.map((p) => p.label)).toEqual(["Mac", "iPhone"]);

    const request = expectOk(await board.loginOptions());
    const response = await authenticator.authenticate(request.options, ORIGIN);
    expectOk(await board.loginVerify({ response, label: "iPhone" }));
  });

  it("AC-8-8 確かめ直してから 5 分を過ぎたセッションでは、追加も削除もできない", async () => {
    const { board, authenticator, sessionId } = await setUp("passkey-late");
    const added = await addPasskey(board, sessionId);
    expect(added.result).toEqual({ ok: true });

    await setNow(board, T0 + 5 * MINUTE);
    expect((await addPasskey(board, sessionId)).result).toEqual({
      ok: false,
      error: "reauth-required",
    });
    expect(await board.deletePasskey(sessionId, added.authenticator.id)).toEqual({
      ok: false,
      error: "reauth-required",
    });

    expect(await reauth(board, sessionId, authenticator)).toEqual({ ok: true });
    expect(await board.deletePasskey(sessionId, added.authenticator.id)).toEqual({ ok: true });
  });

  it("AC-8-8 オプションを取ったあとに 5 分を過ぎたら、追加できない", async () => {
    const { board, sessionId } = await setUp("passkey-late-verify");
    const authenticator = await createAuthenticator();
    const options = expectOk(await board.addPasskeyOptions(sessionId));
    const response = await authenticator.register(options.options, ORIGIN);

    await setNow(board, T0 + 5 * MINUTE);
    expect(await board.addPasskeyVerify({ sessionId, response, label: "x" })).toEqual({
      ok: false,
      error: "reauth-required",
    });
  });

  it("AC-8-8 消したパスキーではログインできない", async () => {
    const { board, sessionId } = await setUp("passkey-delete");
    const { authenticator } = await addPasskey(board, sessionId);
    expect(await board.deletePasskey(sessionId, authenticator.id)).toEqual({ ok: true });

    const request = expectOk(await board.loginOptions());
    const response = await authenticator.authenticate(request.options, ORIGIN);
    expect(await board.loginVerify({ response, label: "x" })).toEqual({
      ok: false,
      error: "verification-failed",
    });
  });

  it("AC-8-9 最後の 1 つのパスキーは削除できない", async () => {
    const { board, authenticator, sessionId } = await setUp("passkey-last");
    expect(await board.deletePasskey(sessionId, authenticator.id)).toEqual({
      ok: false,
      error: "last-passkey",
    });
    expect(await board.listPasskeys()).toHaveLength(1);
  });

  it("ないパスキーは not-found を返す", async () => {
    const { board, sessionId } = await setUp("passkey-missing");
    await addPasskey(board, sessionId);
    expect(await board.deletePasskey(sessionId, "nope")).toEqual({
      ok: false,
      error: "not-found",
    });
  });

  it("登録済みのパスキーを、もう一度足すことはできない", async () => {
    const { board, authenticator, sessionId } = await setUp("passkey-duplicate");
    const options = expectOk(await board.addPasskeyOptions(sessionId));
    expect(options.options.excludeCredentials?.map((c) => c.id)).toEqual([authenticator.id]);
    const response = await authenticator.register(options.options, ORIGIN);
    expect(await board.addPasskeyVerify({ sessionId, response, label: "x" })).toEqual({
      ok: false,
      error: "verification-failed",
    });
  });
});
