import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { cookieOf, get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";
import { connect } from "./ws-helpers";

async function _secondDevice(recoveryCode: string) {
  return cookieOf(await post("/api/auth/recovery", { code: recoveryCode, label: "phone" }));
}

describe("WebSocket の接続（T-50）", () => {
  it("AC-8-2 別のオリジンからの接続は 403", async () => {
    const { cookie } = await registerFirstPasskey("ws-origin");
    const conn = await connect({ cookie, origin: "https://evil.example" });
    expect(conn.res.status).toBe(403);
    expect(conn.ws).toBeNull();
    const none = await exports.default.fetch(`${ORIGIN}/api/ws`, {
      headers: { upgrade: "websocket", cookie },
    });
    expect(none.status).toBe(403);
  });

  it("AC-8-2 ログインしていない接続は 401", async () => {
    const conn = await connect({});
    expect(conn.res.status).toBe(401);
    expect(conn.ws).toBeNull();
  });

  it("ログインしていれば、つながる", async () => {
    const { cookie } = await registerFirstPasskey("ws-ok");
    const conn = await connect({ cookie });
    expect(conn.res.status).toBe(101);
    expect(conn.ws).not.toBeNull();
  });

  it("WebSocket への切り替えでない要求は 426", async () => {
    const { cookie } = await registerFirstPasskey("ws-no-upgrade");
    expect((await get("/api/ws", { cookie, origin: ORIGIN })).status).toBe(426);
  });

  it("6 本目で一番古い接続が切れる", async () => {
    const { cookie } = await registerFirstPasskey("ws-limit");
    const conns = [];
    for (let i = 0; i < 6; i++) conns.push(await connect({ cookie }));

    expect(await conns[0]?.closed()).toBe(4002);
    for (const conn of conns.slice(1)) expect(conn.closeCode).toBeNull();
  });
});
