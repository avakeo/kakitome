import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ulid } from "../domain/ulid";
import { boardStub } from "./board";
import { cookieOf, get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";
import { connect } from "./ws-helpers";

async function secondDevice(recoveryCode: string) {
  return cookieOf(await post("/api/auth/recovery", { code: recoveryCode, label: "phone" }));
}

describe("変更の知らせと、接続を切るとき（T-51）", () => {
  it("AC-7-2 追加、書き換え、削除のたびに、中身を含まない changed と seq が届く", async () => {
    const { cookie } = await registerFirstPasskey("ws-changed");
    const conn = await connect({ cookie });
    const id = ulid(Date.now());

    const added = await (await post("/api/items", { id, slot: 0, body: "秘密" }, { cookie })).json<{
      seq: number;
    }>();
    expect(await conn.message(0)).toEqual({ type: "changed", seq: added.seq });
    expect(conn.messages[0]).not.toContain("秘密");

    await exports.default.fetch(`${ORIGIN}/api/items/${id}`, {
      method: "PATCH",
      headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ body: "後" }),
    });
    expect(await conn.message(1)).toEqual({ type: "changed", seq: added.seq + 1 });

    await exports.default.fetch(`${ORIGIN}/api/items/${id}`, {
      method: "DELETE",
      headers: { cookie, origin: ORIGIN },
    });
    expect(await conn.message(2)).toEqual({ type: "changed", seq: added.seq + 2 });
  });

  it("書き込みに失敗して何も変わらなかったときは、知らせない", async () => {
    const { cookie } = await registerFirstPasskey("ws-no-change");
    const conn = await connect({ cookie });
    await post("/api/items", { id: ulid(Date.now()), slot: 0, body: " " }, { cookie });
    const id = ulid(Date.now());
    const added = await (await post("/api/items", { id, slot: 0, body: "a" }, { cookie })).json<{
      seq: number;
    }>();
    expect(await conn.message(0)).toEqual({ type: "changed", seq: added.seq });
  });

  it("AC-8-14 ログアウトすると、その端末の WebSocket が切れる。ほかの端末の接続は残る", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("ws-logout");
    const phone = await secondDevice(recoveryCodes[0] ?? "");
    const mine = await connect({ cookie });
    const other = await connect({ cookie: phone });

    await post("/api/auth/logout", {}, { cookie });
    expect(await mine.closed()).toBe(4001);

    const id = ulid(Date.now());
    await post("/api/items", { id, slot: 0, body: "a" }, { cookie: phone });
    expect(await other.message(0)).toMatchObject({ type: "changed" });
    expect(other.closeCode).toBeNull();
  });

  it("AC-13-2 ほかの端末のセッションを無効にすると、その端末の WebSocket はすぐに切れる", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("ws-revoke");
    const phone = await secondDevice(recoveryCodes[0] ?? "");
    const other = await connect({ cookie: phone });
    const list = await (await get("/api/sessions", { cookie })).json<
      { id: string; current: boolean }[]
    >();
    const target = list.find((s) => !s.current)?.id ?? "";

    await exports.default.fetch(`${ORIGIN}/api/sessions/${target}`, {
      method: "DELETE",
      headers: { cookie, origin: ORIGIN },
    });
    expect(await other.closed()).toBe(4001);
  });

  it("AC-8-7 設定トークンで登録し直すと、すべての WebSocket が切れる", async () => {
    const { cookie } = await registerFirstPasskey("ws-reset-1");
    const conn = await connect({ cookie });
    await registerFirstPasskey("ws-reset-2");
    expect(await conn.closed()).toBe(4001);
  });

  it("セッションの期限が過ぎた接続は、次の知らせのときに切る", async () => {
    const { cookie, recoveryCodes } = await registerFirstPasskey("ws-expired");
    const conn = await connect({ cookie });
    const later = Date.now() + 31 * 24 * 60 * 60 * 1000;
    await runInDurableObject(boardStub(env), async (instance) => {
      instance.now = () => later;
    });
    // 期限の切れていない端末から書き込んで、知らせを出す
    const fresh = await secondDevice(recoveryCodes[0] ?? "");
    await post("/api/items", { id: ulid(later), slot: 0, body: "a" }, { cookie: fresh });
    expect(await conn.closed()).toBe(4001);
    await runInDurableObject(boardStub(env), async (instance) => {
      instance.now = () => Date.now();
    });
  });
});
