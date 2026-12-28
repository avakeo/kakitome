import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ulid } from "../domain/ulid";
import { get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

function send(method: string, path: string, cookie: string, body?: unknown) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

type Item = { id: string; body: string; seq: number; lifetime: string };
type Changes = { reset: boolean; seq: number; items: Item[]; deleted: string[] };

describe("項目の API（T-40）", () => {
  it("AC-2-1 POST /api/items で足した項目が、GET /api/changes に出る", async () => {
    const { cookie } = await registerFirstPasskey("items-add");
    const id = ulid(Date.now());
    const res = await post("/api/items", { id, slot: 0, body: "こんにちは" }, { cookie });
    expect(res.status).toBe(201);
    const item = await res.json<Item>();
    expect(item).toMatchObject({ id, body: "こんにちは" });

    const changes = await (await get("/api/changes?since=0", { cookie })).json<Changes>();
    expect(changes.items.map((i) => i.id)).toContain(id);
  });

  it("AC-2-4 上限を超えたテキストは 413 で断り、上限の大きさを返す", async () => {
    const { cookie } = await registerFirstPasskey("items-too-large");
    const body = "a".repeat(1024 * 1024 + 1);
    const res = await post("/api/items", { id: ulid(Date.now()), slot: 0, body }, { cookie });
    expect(res.status).toBe(413);
    expect(res.headers.get("content-type")).toMatch(/^application\/problem\+json/);
    expect(await res.json()).toMatchObject({
      type: "text-too-large",
      status: 413,
      limitBytes: 1024 * 1024,
    });
  });

  it("AC-12-3 設定の上限を変えると、API へ直接送った項目もその上限で確かめる", async () => {
    const { cookie } = await registerFirstPasskey("items-settings-limit");
    const settings = await (await get("/api/settings", { cookie })).json<Record<string, unknown>>();
    const put = await send("PUT", "/api/settings", cookie, { ...settings, textLimitBytes: 1024 });
    expect(put.status).toBe(200);

    const res = await post(
      "/api/items",
      { id: ulid(Date.now()), slot: 0, body: "a".repeat(1025) },
      { cookie },
    );
    expect(await res.json()).toMatchObject({ type: "text-too-large", limitBytes: 1024 });
  });

  it("空のテキスト、形の違う id や寿命は 400", async () => {
    const { cookie } = await registerFirstPasskey("items-invalid");
    const cases = [
      { id: ulid(Date.now()), slot: 0, body: "  " },
      { id: "x", slot: 0, body: "a" },
      { id: ulid(Date.now()), slot: 9, body: "a" },
      { id: ulid(Date.now()), slot: 0, body: "a", lifetime: "1y" },
      { id: ulid(Date.now()), slot: 0 },
    ];
    for (const body of cases) {
      const res = await post("/api/items", body, { cookie });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("AC-5-1 AC-6-3 PATCH で書き換え、DELETE で消し、10 秒以内なら restore で戻せる", async () => {
    const { cookie } = await registerFirstPasskey("items-edit");
    const id = ulid(Date.now());
    await post("/api/items", { id, slot: 1, body: "前" }, { cookie });

    const patched = await send("PATCH", `/api/items/${id}`, cookie, { body: "後" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ body: "後" });

    expect((await send("DELETE", `/api/items/${id}`, cookie)).status).toBe(204);
    const restored = await send("POST", `/api/items/${id}/restore`, cookie, {});
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ id, body: "後" });
  });

  it("AC-6-4 consume は、1 回コピーで消える項目なら消し、ほかの項目では何もしない", async () => {
    const { cookie } = await registerFirstPasskey("items-consume");
    const once = ulid(Date.now());
    const keep = ulid(Date.now());
    await post("/api/items", { id: once, slot: 0, body: "a", lifetime: "once" }, { cookie });
    await post("/api/items", { id: keep, slot: 0, body: "b" }, { cookie });

    expect(await (await send("POST", `/api/items/${once}/consume`, cookie, {})).json()).toEqual({
      consumed: true,
    });
    expect(await (await send("POST", `/api/items/${keep}/consume`, cookie, {})).json()).toEqual({
      consumed: false,
    });
    // Board はこのファイルのテストで共有しているので、ほかのテストの項目も並ぶ
    const ids = (await (await get("/api/changes?since=0", { cookie })).json<Changes>()).items.map(
      (i) => i.id,
    );
    expect(ids).toContain(keep);
    expect(ids).not.toContain(once);
  });

  it("ない項目への書き換え、削除、consume は 404", async () => {
    const { cookie } = await registerFirstPasskey("items-missing");
    const id = ulid(Date.now());
    expect((await send("PATCH", `/api/items/${id}`, cookie, { body: "a" })).status).toBe(404);
    expect((await send("DELETE", `/api/items/${id}`, cookie)).status).toBe(404);
    expect((await send("POST", `/api/items/${id}/consume`, cookie, {})).status).toBe(404);
  });

  it("since が数でないときは 400", async () => {
    const { cookie } = await registerFirstPasskey("items-since");
    expect((await get("/api/changes?since=abc", { cookie })).status).toBe(400);
    expect((await get("/api/changes?since=-1", { cookie })).status).toBe(400);
  });

  it("AC-12-1 設定の範囲の外の値は 400 で断り、どの欄が外れたかを返す", async () => {
    const { cookie } = await registerFirstPasskey("settings-invalid");
    const res = await send("PUT", "/api/settings", cookie, {
      textLimitBytes: 1,
      imageLimitBytes: 15 * 1024 * 1024,
      defaultLifetime: "24h",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      type: "invalid-settings",
      errors: [{ field: "textLimitBytes" }],
    });
  });

  it("AC-8-2 ログインしていなければ、項目の API はすべて 401", async () => {
    expect((await get("/api/changes?since=0")).status).toBe(401);
    expect((await post("/api/items", {})).status).toBe(401);
  });
});
