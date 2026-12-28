import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createAuthenticator } from "../board/test-authenticator";
import { boardStub } from "./board";
import { get, ORIGIN, post, registerFirstPasskey } from "./test-helpers";

type Creation = Parameters<Awaited<ReturnType<typeof createAuthenticator>>["register"]>[0];
type Request = Parameters<Awaited<ReturnType<typeof createAuthenticator>>["authenticate"]>[0];

async function shiftClock(ms: number) {
  const at = Date.now() + ms;
  await runInDurableObject(boardStub(env), (instance) => {
    instance.now = () => at;
  });
}

async function addPasskey(cookie: string) {
  const authenticator = await createAuthenticator();
  const optionsRes = await post("/api/passkeys/options", {}, { cookie });
  if (optionsRes.status !== 200) return { authenticator, res: optionsRes };
  const response = await authenticator.register(await optionsRes.json<Creation>(), ORIGIN);
  return {
    authenticator,
    res: await post("/api/passkeys", { response, label: "iPhone" }, { cookie }),
  };
}

describe("確かめ直しとパスキーの API（T-35）", () => {
  it("AC-8-8 確かめ直したばかりなら、パスキーを足して一覧に出せ、消せる", async () => {
    const { cookie } = await registerFirstPasskey("passkeys-route-token");
    const { authenticator, res } = await addPasskey(cookie);
    expect(res.status).toBe(201);

    const list = await (await get("/api/passkeys", { cookie })).json<{ label: string }[]>();
    expect(list.map((p) => p.label)).toEqual(["Mac", "iPhone"]);

    const del = await exports.default.fetch(`${ORIGIN}/api/passkeys/${authenticator.id}`, {
      method: "DELETE",
      headers: { cookie, origin: ORIGIN },
    });
    expect(del.status).toBe(204);
  });

  it("AC-8-8 確かめ直してから 5 分を過ぎたセッションでは 403 になり、確かめ直すとまた使える", async () => {
    const { authenticator, cookie } = await registerFirstPasskey("passkeys-late-token");
    await shiftClock(5 * 60 * 1000);
    expect((await addPasskey(cookie)).res.status).toBe(403);

    const options = await (await post("/api/auth/reauth/options", {}, { cookie })).json<Request>();
    const response = await authenticator.authenticate(options, ORIGIN);
    expect((await post("/api/auth/reauth/verify", { response }, { cookie })).status).toBe(204);
    expect((await addPasskey(cookie)).res.status).toBe(201);
  });

  it("AC-8-9 最後の 1 つのパスキーを消そうとすると 409", async () => {
    const { authenticator, cookie } = await registerFirstPasskey("passkeys-last-token");
    const res = await exports.default.fetch(`${ORIGIN}/api/passkeys/${authenticator.id}`, {
      method: "DELETE",
      headers: { cookie, origin: ORIGIN },
    });
    expect(res.status).toBe(409);
  });

  it("確かめ直しの API は、ログインしていなければ 401", async () => {
    expect((await post("/api/auth/reauth/options", {})).status).toBe(401);
    expect((await get("/api/passkeys")).status).toBe(401);
  });
});
