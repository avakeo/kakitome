import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { boardStub } from "./board";
import app from "./index";
import { get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

type Key = {
  id: string;
  label: string;
  slot: number;
  createdAt: number;
  lastUsedAt: number | null;
};
type Item = { id: string; slot: number; kind: string; body: string; lifetime: string };

// Board はこのファイルのテストで共有する。登録し直すと鍵が消えるので、登録は最初の 1 回だけにする
let cookie = "";
beforeAll(async () => {
  cookie = (await registerFirstPasskey("send")).cookie;
});

function request(method: string, path: string, headers: Record<string, string>, body?: string) {
  return exports.default.fetch(`${ORIGIN}${path}`, { method, headers, body: body ?? null });
}

/** 「ショートカット」から送るのと同じ形。Cookie も Origin も付かない。 */
function send(token: string, body: unknown) {
  return request(
    "POST",
    "/api/send",
    { authorization: `Bearer ${token}`, "content-type": "application/json" },
    JSON.stringify(body),
  );
}

async function createKey(slot = 0, label = "iPhone"): Promise<{ token: string; key: Key }> {
  const res = await post("/api/send-keys", { label, slot }, { cookie });
  expect(res.status).toBe(201);
  return res.json();
}

function revoke(id: string) {
  return request("DELETE", `/api/send-keys/${id}`, { cookie, origin: ORIGIN });
}

async function items(): Promise<Item[]> {
  const res = await get("/api/changes?since=0", { cookie });
  return (await res.json<{ items: Item[] }>()).items;
}

describe("送信用の鍵で送る（T-116）", () => {
  it("AC-16-9 鍵を付けてテキストを送ると、鍵に決めたスロットに、既定の寿命で項目が追加される", async () => {
    const settings = await (await get("/api/settings", { cookie })).json<object>();
    const headers = { cookie, origin: ORIGIN, "content-type": "application/json" };
    const changed = JSON.stringify({ ...settings, defaultLifetime: "1h" });
    expect((await request("PUT", "/api/settings", headers, changed)).status).toBe(200);

    const { token, key } = await createKey(3);
    const res = await send(token, { text: "iPhone から\nhttps://example.com/" });
    expect(res.status).toBe(201);
    expect(await items()).toContainEqual(
      expect.objectContaining({
        slot: 3,
        kind: "text",
        body: "iPhone から\nhttps://example.com/",
        lifetime: "1h",
      }),
    );

    await request("PUT", "/api/settings", headers, JSON.stringify(settings));
    await revoke(key.id);
  });

  it("AC-16-9 本文でスロット、寿命、id を送っても使わない。鍵に決めたスロットに追加する", async () => {
    const { token, key } = await createKey(2);
    const id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    await send(token, { text: "スロットは鍵で決まる", slot: 5, lifetime: "forever", id });
    const added = (await items()).find((item) => item.body === "スロットは鍵で決まる");
    expect(added).toMatchObject({ slot: 2, lifetime: "24h" });
    expect(added?.id).not.toBe(id);
    await revoke(key.id);
  });

  it("AC-16-9 上限を超えたテキストは 413、空のテキストと形の違う本文は 400 で、どれも追加しない", async () => {
    const { token, key } = await createKey();
    const before = (await items()).length;

    const large = await send(token, { text: "a".repeat(1024 * 1024 + 1) });
    expect(large.status).toBe(413);
    expect(await large.json()).toMatchObject({ type: "text-too-large", limitBytes: 1024 * 1024 });
    for (const body of [{ text: " \n" }, {}, { text: 1 }, []]) {
      expect((await send(token, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await items()).toHaveLength(before);
    await revoke(key.id);
  });

  it("AC-16-10 追加の応答に、項目の中身も番号も入れない", async () => {
    const { token, key } = await createKey();
    const res = await send(token, { text: "応答に入れない" });
    expect(await res.json()).toEqual({ ok: true });
    await revoke(key.id);
  });

  it("AC-16-10 送信用の鍵では、ログインが要る API がすべて 401 になる", async () => {
    const { token, key } = await createKey();
    // ログインの前に使う API。どれも、鍵を付けてもログインしたことにはならない
    const open = new Set([
      "/api/health",
      "/api/send",
      "/api/auth/setup/options",
      "/api/auth/setup/verify",
      "/api/auth/login/options",
      "/api/auth/login/verify",
      "/api/auth/recovery",
      "/api/app/authorize/options",
      "/api/app/authorize/verify",
      "/api/app/token",
      "/api/app/refresh",
    ]);
    // 実際のルートの一覧から作るので、あとから足した API も確かめられる
    const routes = app.routes.filter((r) => r.method !== "ALL" && !open.has(r.path));
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining([
        "GET /api/changes",
        "GET /api/images/:id",
        "GET /api/settings",
        "GET /api/sessions",
        "GET /api/send-keys",
        "POST /api/send-keys",
        "GET /api/ws",
      ]),
    );
    for (const { method, path } of routes) {
      const res = await request(method, path.replace(":id", key.id), {
        authorization: `Bearer ${token}`,
        // WebSocket は先に Origin を確かめる。正しい Origin でも、鍵では通らないことを見る
        origin: ORIGIN,
        upgrade: "websocket",
      });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    await revoke(key.id);
  });

  it("AC-16-10 ログインした Cookie やアプリのトークンの形では、/api/send を使えない", async () => {
    const json = { "content-type": "application/json" };
    const body = JSON.stringify({ text: "送れない" });
    const sessionToken = cookie.slice(cookie.indexOf("=") + 1);

    expect((await request("POST", "/api/send", { ...json, cookie }, body)).status).toBe(401);
    expect((await request("POST", "/api/send", json, body)).status).toBe(401);
    expect((await send(sessionToken, { text: "送れない" })).status).toBe(401);
    expect((await send("short", { text: "送れない" })).status).toBe(401);
    expect((await items()).map((item) => item.body)).not.toContain("送れない");
  });
});

describe("送信用の鍵の管理（T-116）", () => {
  it("AC-16-8 POST /api/send-keys で鍵を作る。応答はキャッシュさせない", async () => {
    const res = await post("/api/send-keys", { label: "iPhone", slot: 4 }, { cookie });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { token, key } = await res.json<{ token: string; key: Key }>();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key).toMatchObject({ label: "iPhone", slot: 4, lastUsedAt: null });
    await revoke(key.id);
  });

  it("AC-16-8 確かめ直してから 5 分を過ぎたら 403、名前やスロットがおかしければ 400", async () => {
    for (const body of [{ label: "", slot: 0 }, { label: "a", slot: 7 }, { label: "a" }, {}]) {
      const res = await post("/api/send-keys", body, { cookie });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }

    const setReauth = (at: number) =>
      runInDurableObject(boardStub(env), (_, state) => {
        state.storage.sql.exec("UPDATE sessions SET reauth_at = ?", at);
      });
    await setReauth(Date.now() - 5 * 60 * 1000);
    const res = await post("/api/send-keys", { label: "a", slot: 0 }, { cookie });
    await setReauth(Date.now());
    expect(res.status).toBe(403);
  });

  it("AC-16-11 一覧に名前、スロット、作った時刻、最後に使った時刻が並び、鍵とハッシュは入らない", async () => {
    const { token, key } = await createKey(1, "一覧の鍵");
    await send(token, { text: "使った" });

    const res = await get("/api/send-keys", { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ ...key, lastUsedAt: expect.any(Number) }]);
    await revoke(key.id);
  });

  it("AC-16-11 無効にした鍵は、次のリクエストから 401 になる。確かめ直しは要らない", async () => {
    const { token, key } = await createKey();
    await runInDurableObject(boardStub(env), (_, state) => {
      state.storage.sql.exec("UPDATE sessions SET reauth_at = NULL");
    });
    const revoked = await revoke(key.id);
    await runInDurableObject(boardStub(env), (_, state) => {
      state.storage.sql.exec("UPDATE sessions SET reauth_at = ?", Date.now());
    });

    expect(revoked.status).toBe(204);
    expect((await send(token, { text: "もう送れない" })).status).toBe(401);
    expect((await revoke(key.id)).status).toBe(404);
  });

  it("AC-16-12 6 個目の鍵は 409 で断る", async () => {
    const keys = [];
    for (let i = 0; i < 5; i++) keys.push(await createKey(0, `鍵 ${i}`));
    const res = await post("/api/send-keys", { label: "6 個目", slot: 0 }, { cookie });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ type: "too-many-send-keys" });
    for (const { key } of keys) await revoke(key.id);
  });
});
