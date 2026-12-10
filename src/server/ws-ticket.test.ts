import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { boardStub } from "./board";
import { appTokensForTest, ORIGIN, registerFirstPasskey } from "./test-helpers";
import { connect } from "./ws-helpers";

const APP_ORIGIN = "tauri://localhost";

async function takeTicket(accessToken: string) {
  return exports.default.fetch(`${ORIGIN}/api/ws/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, origin: APP_ORIGIN },
  });
}

async function ticketForTest(name: string) {
  const { tokens } = await appTokensForTest(name);
  const res = await takeTicket(tokens.accessToken);
  expect(res.status).toBe(200);
  return res.json<{ ticket: string; expiresIn: number }>();
}

describe("WebSocket のチケット（T-92）", () => {
  it("AC-14-6 Bearer で取ったチケットで、アプリのオリジンからつながる", async () => {
    const { ticket, expiresIn } = await ticketForTest("ws-ticket-ok");
    expect(expiresIn).toBe(30);

    const conn = await connect({ origin: APP_ORIGIN }, `?ticket=${ticket}`);
    expect(conn.res.status).toBe(101);
    expect(conn.ws).not.toBeNull();
  });

  it("AC-14-6 本文が空の POST（WebKit が Content-Length: 0 で送る）でも、チケットを取れる", async () => {
    const { tokens } = await appTokensForTest("ws-ticket-empty-body");
    const res = await exports.default.fetch(`${ORIGIN}/api/ws/ticket`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens.accessToken}`,
        origin: APP_ORIGIN,
        "content-type": "text/plain;charset=UTF-8",
        "content-length": "0",
      },
      body: "",
    });
    expect(res.status).toBe(200);
  });

  it("AC-14-6 チケットは 1 回だけ使える", async () => {
    const { ticket } = await ticketForTest("ws-ticket-once");

    expect((await connect({ origin: APP_ORIGIN }, `?ticket=${ticket}`)).res.status).toBe(101);
    expect((await connect({ origin: APP_ORIGIN }, `?ticket=${ticket}`)).res.status).toBe(401);
  });

  it("AC-14-6 チケットは 30 秒で切れる", async () => {
    const { ticket } = await ticketForTest("ws-ticket-expiry");
    const stub = boardStub(env);
    await runInDurableObject(stub, (instance) => {
      instance.now = () => Date.now() + 30 * 1000;
    });
    try {
      expect((await connect({ origin: APP_ORIGIN }, `?ticket=${ticket}`)).res.status).toBe(401);
    } finally {
      await runInDurableObject(stub, (instance) => {
        instance.now = () => Date.now();
      });
    }
  });

  it("AC-14-6 チケットでも、アプリのオリジン以外からはつながれない", async () => {
    const { ticket } = await ticketForTest("ws-ticket-origin");

    expect((await connect({ origin: ORIGIN }, `?ticket=${ticket}`)).res.status).toBe(403);
    expect(
      (await connect({ origin: "https://evil.example" }, `?ticket=${ticket}`)).res.status,
    ).toBe(403);
    // 断っただけなので、チケットはまだ使える
    expect((await connect({ origin: APP_ORIGIN }, `?ticket=${ticket}`)).res.status).toBe(101);
  });

  it("AC-14-6 チケットは Bearer のアクセストークンがなければ出さない", async () => {
    const { cookie } = await registerFirstPasskey("ws-ticket-cookie");
    const res = await exports.default.fetch(`${ORIGIN}/api/ws/ticket`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
    });
    expect(res.status).toBe(401);
  });
});
