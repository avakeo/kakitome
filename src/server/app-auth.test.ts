import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { newPkceVerifier, pkceChallenge } from "../domain/app-auth";
import { boardStub } from "./board";
import { get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

const PORT = 49152;

type Tokens = { accessToken: string; refreshToken: string; expiresIn: number };

async function authorize(
  authenticator: Awaited<ReturnType<typeof registerFirstPasskey>>["authenticator"],
  options: {
    device?: "mac" | "windows";
    port?: number;
    purpose?: "login" | "reauth";
    sessionId?: string;
  } = {},
) {
  const device = options.device ?? "mac";
  const port = options.port ?? PORT;
  const verifier = newPkceVerifier();
  const codeChallenge = await pkceChallenge(verifier);
  const body = {
    port,
    codeChallenge,
    device,
    ...(options.purpose ? { purpose: options.purpose } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
  };
  const optionsRes = await post("/api/app/authorize/options", body);
  expect(optionsRes.status).toBe(200);
  const request = await optionsRes.json();
  const response = await authenticator.authenticate(
    request as Parameters<typeof authenticator.authenticate>[0],
    ORIGIN,
  );
  const verifyRes = await post("/api/app/authorize/verify", { ...body, response });
  expect(verifyRes.status).toBe(200);
  const { code } = await verifyRes.json<{ code: string }>();
  return { code, verifier, codeChallenge, port, device };
}

async function appLogin(
  authenticator: Awaited<ReturnType<typeof registerFirstPasskey>>["authenticator"],
  options: { device?: "mac" | "windows"; port?: number } = {},
): Promise<Tokens> {
  const { code, verifier } = await authorize(authenticator, options);
  const res = await post("/api/app/token", { code, codeVerifier: verifier });
  expect(res.status).toBe(200);
  return res.json<Tokens>();
}

function refresh(refreshToken: string) {
  return post("/api/app/refresh", { refreshToken });
}

function del(path: string, cookie: string) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: "DELETE",
    headers: { cookie, origin: ORIGIN },
  });
}

/** アプリのログインを 1 つ作る。ブラウザのセッションとパスキーも返す。 */
async function loginForTest(name: string, device: "mac" | "windows" = "mac") {
  const registered = await registerFirstPasskey(name);
  const tokens = await appLogin(registered.authenticator, { device });
  const sessions = await (await get("/api/sessions", { cookie: registered.cookie })).json<
    { id: string; label: string }[]
  >();
  const app = sessions.find((session) => session.label.startsWith("kakitome アプリ（"));
  if (!app) throw new Error("アプリのセッションがない");
  return { ...registered, tokens, app, sessions };
}

describe("アプリのログイン（T-91）", () => {
  it("AC-14-7 ブラウザでログイン済みでも、パスキーで確かめないと認可コードは出ない", async () => {
    const { authenticator, cookie } = await registerFirstPasskey("app-14-7");
    const verifier = newPkceVerifier();
    const codeChallenge = await pkceChallenge(verifier);
    const optionsRes = await post("/api/app/authorize/options", {
      port: PORT,
      codeChallenge,
      device: "mac",
    });
    expect(optionsRes.status).toBe(200);
    const request = await optionsRes.json();

    // Cookie があっても、パスキーの応答がなければ認可コードは出ない
    const noPasskey = await post(
      "/api/app/authorize/verify",
      { port: PORT, codeChallenge, device: "mac", response: {} },
      { cookie },
    );
    expect(noPasskey.status).toBe(401);

    const response = await authenticator.authenticate(
      request as Parameters<typeof authenticator.authenticate>[0],
      ORIGIN,
    );
    const verifyRes = await post(
      "/api/app/authorize/verify",
      { port: PORT, codeChallenge, device: "mac", response },
      { cookie },
    );
    expect(verifyRes.status).toBe(200);
    const { code } = await verifyRes.json<{ code: string }>();

    const tokenRes = await post("/api/app/token", { code, codeVerifier: verifier });
    expect(tokenRes.status).toBe(200);
    const tokens = await tokenRes.json<Tokens>();
    expect(tokens.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokens.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokens.expiresIn).toBe(15 * 60);

    // 認可コードは 1 回だけ使える
    expect((await post("/api/app/token", { code, codeVerifier: verifier })).status).toBe(401);
  });

  it("AC-14-7 認可コードは PKCE の検証値が合うときだけトークンに換えられる", async () => {
    const { authenticator } = await registerFirstPasskey("app-pkce");
    const { code, verifier } = await authorize(authenticator);

    expect((await post("/api/app/token", { code, codeVerifier: newPkceVerifier() })).status).toBe(
      401,
    );
    // 間違った検証値で使ったコードは、あとから正しい値でも使えない
    expect((await post("/api/app/token", { code, codeVerifier: verifier })).status).toBe(401);
  });

  it("AC-14-7 戻り先の番号と PKCE の値がおかしいときは、オプションを返さない", async () => {
    await registerFirstPasskey("app-invalid");
    const codeChallenge = await pkceChallenge(newPkceVerifier());
    for (const body of [
      { port: 1023, codeChallenge, device: "mac" },
      { port: 65536, codeChallenge, device: "mac" },
      { port: PORT, codeChallenge: "short", device: "mac" },
      { port: PORT, codeChallenge, device: "linux" },
    ]) {
      expect((await post("/api/app/authorize/options", body)).status).toBe(400);
    }
  });

  it("AC-14-8 アプリのログインは端末の一覧に出て、無効にするとトークンを作り直せない", async () => {
    const { cookie, tokens, app, sessions } = await loginForTest("app-14-8");

    expect(app.label).toBe("kakitome アプリ（mac）");
    expect(sessions.map((session) => session.label)).toEqual(["Mac", "kakitome アプリ（mac）"]);

    expect((await del(`/api/sessions/${app.id}`, cookie)).status).toBe(204);
    expect((await refresh(tokens.refreshToken)).status).toBe(401);
    const after = await (await get("/api/sessions", { cookie })).json<{ label: string }[]>();
    expect(after.map((session) => session.label)).toEqual(["Mac"]);
  });

  it("AC-14-8 使い回したリフレッシュトークンが来たら、セッションごと無効にする", async () => {
    const { authenticator, cookie } = await registerFirstPasskey("app-reuse");
    const first = await appLogin(authenticator);

    const rotatedRes = await refresh(first.refreshToken);
    expect(rotatedRes.status).toBe(200);
    const second = await rotatedRes.json<Tokens>();
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.expiresIn).toBe(15 * 60);

    // 使い終わったリフレッシュトークンをもう一度使うと、セッションごと無効になる
    expect((await refresh(first.refreshToken)).status).toBe(401);
    expect((await refresh(second.refreshToken)).status).toBe(401);
    const sessions = await (await get("/api/sessions", { cookie })).json<{ label: string }[]>();
    expect(sessions.map((session) => session.label)).toEqual(["Mac"]);
  });

  it("AC-14-7 認可コードは 60 秒で切れる", async () => {
    const { authenticator } = await registerFirstPasskey("app-expiry");
    const { code, verifier } = await authorize(authenticator);

    const stub = boardStub(env);
    await runInDurableObject(stub, (instance) => {
      instance.now = () => Date.now() + 60 * 1000;
    });
    try {
      expect((await post("/api/app/token", { code, codeVerifier: verifier })).status).toBe(401);
    } finally {
      await runInDurableObject(stub, (instance) => {
        instance.now = () => Date.now();
      });
    }
  });
});

/** アプリ（Rust）からのリクエスト。ブラウザではないので Origin を付けない。 */
function postFromApp(path: string, body: unknown) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("アプリからのトークンの API（修正5）", () => {
  it("AC-14-7 Origin のないアプリからでも、認可コードをトークンに換えて、作り直せる", async () => {
    const { authenticator } = await registerFirstPasskey("app-no-origin");
    const { code, verifier } = await authorize(authenticator);

    const tokenRes = await postFromApp("/api/app/token", { code, codeVerifier: verifier });
    expect(tokenRes.status).toBe(200);
    const tokens = await tokenRes.json<Tokens>();
    const refreshRes = await postFromApp("/api/app/refresh", {
      refreshToken: tokens.refreshToken,
    });
    expect(refreshRes.status).toBe(200);
  });

  it("AC-8-2 Origin を確かめないのはトークンの 2 つだけで、ほかの書き込みは Origin がないと断る", async () => {
    expect((await postFromApp("/api/app/authorize/options", {})).status).toBe(403);
    expect((await postFromApp("/api/app/authorize/verify", {})).status).toBe(403);
    expect((await postFromApp("/api/app/tokenx", {})).status).toBe(403);
    expect((await postFromApp("/api/items", {})).status).toBe(403);
  });
});

describe("アプリのログインの入力（T-91）", () => {
  it("AC-14-8 アプリのログインでは、端末の名前をサーバーが決める", async () => {
    const registered = await loginForTest("app-label-windows", "windows");
    expect(registered.app.label).toBe("kakitome アプリ（windows）");
    // ブラウザのセッションのラベルは、アプリのログインで変わらない
    expect(registered.sessions[0]?.label).toBe("Mac");
  });
});

describe("アプリの確かめ直し（T-93）", () => {
  it("AC-14-10 確かめ直しが要る操作は、ブラウザのパスキーで確かめ直すと通る", async () => {
    const registered = await registerFirstPasskey("app-reauth");
    const tokens = await appLogin(registered.authenticator);
    const bearer = { authorization: `Bearer ${tokens.accessToken}` };
    const session = await (await get("/api/session", bearer)).json<{ id: string }>();

    // ログインから 5 分を過ぎると、確かめ直しが要る
    const stub = boardStub(env);
    await runInDurableObject(stub, (instance) => {
      instance.now = () => Date.now() + 6 * 60 * 1000;
    });
    try {
      expect((await post("/api/recovery-codes", {}, bearer)).status).toBe(403);

      // ブラウザの画面と同じ流れで、パスキーで確かめ直す
      const { code, verifier } = await authorize(registered.authenticator, {
        purpose: "reauth",
        sessionId: session.id,
      });
      const exchanged = await post("/api/app/token", { code, codeVerifier: verifier });
      expect(exchanged.status).toBe(200);
      // 確かめ直しでは、新しいトークンを作らない
      expect(await exchanged.json()).toEqual({ reauthenticated: true });

      expect((await post("/api/recovery-codes", {}, bearer)).status).toBe(200);
    } finally {
      await runInDurableObject(stub, (instance) => {
        instance.now = () => Date.now();
      });
    }
  });

  it("AC-14-7 確かめ直しでも、アプリのセッションの id とパスキーが要る", async () => {
    const registered = await registerFirstPasskey("app-reauth-invalid");
    const browser = await (await get("/api/session", { cookie: registered.cookie })).json<{
      id: string;
    }>();
    const codeChallenge = await pkceChallenge(newPkceVerifier());
    for (const body of [
      { port: PORT, codeChallenge, device: "mac", purpose: "reauth" },
      { port: PORT, codeChallenge, device: "mac", purpose: "reauth", sessionId: "" },
      { port: PORT, codeChallenge, device: "mac", purpose: "reauth", sessionId: browser.id },
      { port: PORT, codeChallenge, device: "mac", purpose: "reauth", sessionId: "01JUNKNOWN" },
    ]) {
      expect((await post("/api/app/authorize/options", body)).status).toBe(400);
    }
  });

  it("AC-14-10 無効にしたアプリのセッションは、確かめ直せない", async () => {
    const registered = await registerFirstPasskey("app-reauth-revoked");
    const tokens = await appLogin(registered.authenticator);
    const app = await (
      await get("/api/session", { authorization: `Bearer ${tokens.accessToken}` })
    ).json<{ id: string }>();
    expect((await del(`/api/sessions/${app.id}`, registered.cookie)).status).toBe(204);

    const codeChallenge = await pkceChallenge(newPkceVerifier());
    const res = await post("/api/app/authorize/options", {
      port: PORT,
      codeChallenge,
      device: "mac",
      purpose: "reauth",
      sessionId: app.id,
    });
    expect(res.status).toBe(400);
  });
});
