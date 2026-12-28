import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { boardStub } from "./board";
import { cookieOf, get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

function del(path: string, cookie: string) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    method: "DELETE",
    headers: { cookie, origin: ORIGIN },
  });
}

async function loginWithRecovery(code: string, label: string) {
  return cookieOf(await post("/api/auth/recovery", { code, label }));
}

describe("ログアウトと端末の API（T-36）", () => {
  it("AC-8-14 ログアウトすると、その端末のセッションは無効になり、Cookie を消し、キャッシュを消すよう伝える", async () => {
    const { cookie } = await registerFirstPasskey("logout-token");
    const res = await post("/api/auth/logout", {}, { cookie });

    expect(res.status).toBe(204);
    expect(res.headers.get("clear-site-data")).toBe('"cache"');
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-kakitome=; .*Max-Age=0/);
    expect((await get("/api/session", { cookie })).status).toBe(401);
  });

  it("AC-13-1 GET /api/sessions は、ログイン中の端末と、いま使っている印を返す", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("sessions-list-token");
    await loginWithRecovery(recoveryCodes[0] ?? "", "iPhone / Safari");

    const list = await (await get("/api/sessions", { cookie })).json<
      { label: string; current: boolean; createdAt: number; lastUsedAt: number }[]
    >();
    expect(list.map((s) => [s.label, s.current])).toEqual([
      ["Mac", true],
      ["iPhone / Safari", false],
    ]);
    expect(list[0]).not.toHaveProperty("reauthAt");
  });

  it("AC-13-2 AC-13-3 ほかの端末を無効にすると、その端末は次のリクエストから 401", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("sessions-revoke-token");
    const phone = await loginWithRecovery(recoveryCodes[0] ?? "", "phone");
    const list = await (await get("/api/sessions", { cookie })).json<
      { id: string; current: boolean }[]
    >();
    const target = list.find((s) => !s.current)?.id ?? "";

    expect((await del(`/api/sessions/${target}`, cookie)).status).toBe(204);
    expect((await get("/api/session", { cookie: phone })).status).toBe(401);
    expect((await get("/api/session", { cookie })).status).toBe(200);
  });

  it("AC-13-3 確かめ直してから 5 分を過ぎたセッションから、ほかの端末を無効にしようとすると 403", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("sessions-403-token");
    const phone = await loginWithRecovery(recoveryCodes[0] ?? "", "phone");
    const list = await (await get("/api/sessions", { cookie })).json<
      { id: string; current: boolean }[]
    >();
    const target = list.find((s) => !s.current)?.id ?? "";

    const at = Date.now() + 5 * 60 * 1000;
    await runInDurableObject(boardStub(env), (instance) => {
      instance.now = () => at;
    });
    expect((await del(`/api/sessions/${target}`, cookie)).status).toBe(403);
    expect((await get("/api/session", { cookie: phone })).status).toBe(200);
  });

  it("ないセッションを無効にしようとすると 404", async () => {
    const { cookie } = await registerFirstPasskey("sessions-404-token");
    expect((await del("/api/sessions/nope", cookie)).status).toBe(404);
  });
});
