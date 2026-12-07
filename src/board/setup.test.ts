import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createAuthenticator } from "./test-authenticator";
import {
  boardAt,
  countRows,
  expectOk,
  newId,
  ORIGIN,
  setSetupToken,
  setupTokenFor,
  T0,
  unwrap,
} from "./test-helpers";

const TOKEN = setupTokenFor("setup-1");
const TOKEN_2 = setupTokenFor("setup-2");

type Stub = Awaited<ReturnType<typeof boardAt>>;

async function register(board: Stub, token = TOKEN, origin = ORIGIN) {
  const authenticator = await createAuthenticator();
  const options = expectOk(await board.setupOptions({ token }));
  const response = await authenticator.register(options.options, origin);
  const result = await board.setupVerify({ token, response, label: "Mac" });
  return { authenticator, result };
}

async function boardWithToken(name: string, token: string | undefined = TOKEN) {
  const board = await boardAt(name, T0);
  await setSetupToken(board, token);
  return board;
}

describe("設定トークンで最初のパスキーを登録する（T-32）", () => {
  it("AC-8-6 パスキーがないとき、設定トークンを入れた人だけが最初のパスキーを登録できる", async () => {
    const board = await boardWithToken("setup-ok");
    expect(await board.setupOptions({ token: "wrong" })).toEqual({
      ok: false,
      error: "invalid-token",
    });

    const { result } = await register(board);
    expect(result.ok).toBe(true);
    expect(await countRows(board, "credentials")).toBe(1);
  });

  it("AC-8-6 間違った設定トークンでは、オプションを取れても登録できない", async () => {
    const board = await boardWithToken("setup-wrong-verify");
    const authenticator = await createAuthenticator();
    const options = expectOk(await board.setupOptions({ token: TOKEN }));
    const response = await authenticator.register(options.options, ORIGIN);

    expect(await board.setupVerify({ token: "wrong", response, label: "Mac" })).toEqual({
      ok: false,
      error: "invalid-token",
    });
    expect(await countRows(board, "credentials")).toBe(0);
  });

  it("AC-8-6 設定トークンは 1 回使うと無効になる", async () => {
    const board = await boardWithToken("setup-once");
    await register(board);

    expect(await board.setupOptions({ token: TOKEN })).toEqual({
      ok: false,
      error: "invalid-token",
    });
  });

  it("AC-8-6 サーバーに設定トークンが入っていなければ、登録できない", async () => {
    const board = await boardWithToken("setup-none", undefined);
    expect(await board.setupOptions({ token: "" })).toEqual({ ok: false, error: "invalid-token" });
    await setSetupToken(board, "");
    expect(await board.setupOptions({ token: "" })).toEqual({ ok: false, error: "invalid-token" });
  });

  it("AC-8-6 サーバーの設定トークンが 32 文字未満なら、正しく入れても登録できない", async () => {
    const short = "a".repeat(31);
    const board = await boardWithToken("setup-short", short);
    expect(await board.setupOptions({ token: short })).toEqual({
      ok: false,
      error: "invalid-token",
    });
    await setSetupToken(board, "a".repeat(32));
    expect((await board.setupOptions({ token: "a".repeat(32) })).ok).toBe(true);
  });

  it("AC-8-7 新しい設定トークンで登録し直すと、それまでのパスキー、セッション、回復コードはすべて無効になる。項目は消えない", async () => {
    const board = await boardWithToken("setup-reset");
    const first = await register(board);
    if (!first.result.ok) throw new Error(first.result.error);
    const other = await board.createSession("iPhone");
    const item = unwrap(await board.addText({ id: newId(T0), slot: 0, body: "残る" }));

    await setSetupToken(board, TOKEN_2);
    const second = await register(board, TOKEN_2);
    if (!second.result.ok) throw new Error(second.result.error);

    expect(await board.authenticate(first.result.token)).toBeNull();
    expect(await board.authenticate(other.token)).toBeNull();
    expect(await board.authenticate(second.result.token)).not.toBeNull();

    const credentialIds = await runInDurableObject(board, (_, state) =>
      state.storage.sql
        .exec<{ id: string }>("SELECT id FROM credentials")
        .toArray()
        .map((row) => row.id),
    );
    expect(credentialIds).toEqual([second.authenticator.id]);
    expect(await countRows(board, "recovery_codes")).toBe(10);
    expect((await board.getChanges(0)).items).toEqual([item]);
  });

  it("AC-8-10 最初のパスキーを登録したとき、回復コードが 10 個返る。サーバーにはハッシュだけを置く", async () => {
    const board = await boardWithToken("setup-recovery");
    const { result } = await register(board);
    if (!result.ok) throw new Error(result.error);

    expect(result.recoveryCodes).toHaveLength(10);
    expect(new Set(result.recoveryCodes).size).toBe(10);
    for (const code of result.recoveryCodes) {
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    }
    const stored = await runInDurableObject(board, (_, state) =>
      state.storage.sql
        .exec<{ code_hash: string }>("SELECT code_hash FROM recovery_codes")
        .toArray()
        .map((row) => row.code_hash),
    );
    for (const code of result.recoveryCodes) expect(stored).not.toContain(code);
  });

  it("登録したら、確かめ直した状態のセッションを作る", async () => {
    const board = await boardWithToken("setup-session");
    const { result } = await register(board);
    if (!result.ok) throw new Error(result.error);

    expect(result.session).toMatchObject({ label: "Mac", reauthAt: T0 });
    expect(await board.authenticate(result.token)).toMatchObject({ id: result.session.id });
  });

  it("別のオリジンで作られた応答は断り、そのチャレンジはもう使えない", async () => {
    const board = await boardWithToken("setup-origin");
    const authenticator = await createAuthenticator();
    const options = expectOk(await board.setupOptions({ token: TOKEN }));

    const evil = await authenticator.register(options.options, "https://evil.example");
    expect(await board.setupVerify({ token: TOKEN, response: evil, label: "Mac" })).toEqual({
      ok: false,
      error: "verification-failed",
    });

    const good = await authenticator.register(options.options, ORIGIN);
    expect(await board.setupVerify({ token: TOKEN, response: good, label: "Mac" })).toEqual({
      ok: false,
      error: "invalid-challenge",
    });
    expect(await countRows(board, "credentials")).toBe(0);
  });

  it("指紋・顔・PIN で確かめていない応答は断る", async () => {
    const board = await boardWithToken("setup-uv");
    const authenticator = await createAuthenticator({ userVerified: false });
    const options = expectOk(await board.setupOptions({ token: TOKEN }));
    const response = await authenticator.register(options.options, ORIGIN);

    expect(await board.setupVerify({ token: TOKEN, response, label: "Mac" })).toEqual({
      ok: false,
      error: "verification-failed",
    });
  });

  it("オプションは design.md の値（UV と resident key が必須、attestation は none、ES256 と RS256）にする", async () => {
    const board = await boardWithToken("setup-options");
    const options = expectOk(await board.setupOptions({ token: TOKEN }));

    expect(options.options).toMatchObject({
      rp: { id: "localhost" },
      attestation: "none",
      authenticatorSelection: { userVerification: "required", residentKey: "required" },
    });
    expect(options.options.pubKeyCredParams.map((p) => p.alg).sort()).toEqual([-257, -7]);
  });
});
