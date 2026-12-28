import { describe, expect, it } from "vitest";
import { cookieOf, post, registerFirstPasskey } from "./test-helpers";
import { connect } from "./ws-helpers";

async function _secondDevice(recoveryCode: string) {
  return cookieOf(await post("/api/auth/recovery", { code: recoveryCode, label: "phone" }));
}

describe("WebSocket のメッセージ（T-52）", () => {
  it("ping には pong が返る", async () => {
    const { cookie } = await registerFirstPasskey("ws-ping");
    const conn = await connect({ cookie });
    conn.ws?.send("ping");
    expect(await conn.raw(0)).toBe("pong");
  });

  it("ping 以外を送ると切れる", async () => {
    const { cookie } = await registerFirstPasskey("ws-other");
    const conn = await connect({ cookie });
    conn.ws?.send("hello");
    expect(await conn.closed()).toBe(1008);
  });
});
