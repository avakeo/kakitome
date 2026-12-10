import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { appTokensForTest, ORIGIN, registerFirstPasskey } from "./test-helpers";

function send(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | null = null,
) {
  return exports.default.fetch(`${ORIGIN}${path}`, { method, headers, body });
}

describe("Bearer のトークン（T-92）", () => {
  it("AC-8-2 アプリのアクセストークンで、API と画像を使える", async () => {
    const { cookie, tokens } = await appTokensForTest("bearer-ok");
    const bearer = { authorization: `Bearer ${tokens.accessToken}` };

    const session = await send("GET", "/api/session", bearer);
    expect(session.status).toBe(200);
    expect((await session.json<{ label: string }>()).label).toBe("kakitome アプリ（mac）");

    const items = await send("GET", "/api/changes?since=0", bearer);
    expect(items.status).toBe(200);

    // Bearer にはブラウザが付ける資格情報がないので、Origin がなくても書き込める
    const created = await send(
      "POST",
      "/api/items",
      { ...bearer, "content-type": "application/json" },
      JSON.stringify({ id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", slot: 0, body: "Bearer のメモ" }),
    );
    expect(created.status).toBe(201);

    // 画像も Bearer で取れる（Cookie で置いたものを、トークンで読み出す）
    const id = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
    const form = new FormData();
    form.set("meta", JSON.stringify({ id, slot: 1 }));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
    form.set("original", new Blob([png], { type: "image/png" }), "a");
    form.set("thumb", new Blob([png], { type: "image/png" }), "t");
    expect(
      (
        await exports.default.fetch(`${ORIGIN}/api/items/image`, {
          method: "POST",
          headers: { cookie, origin: ORIGIN },
          body: form,
        })
      ).status,
    ).toBe(201);

    const image = await send("GET", `/api/images/${id}?v=original`, bearer);
    expect(image.status).toBe(200);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(png);
  });

  it("AC-8-2 Authorization が違えば、Cookie があっても 401 にする", async () => {
    const { cookie } = await registerFirstPasskey("bearer-fallback");
    const res = await send("GET", "/api/session", {
      cookie,
      authorization: `Bearer ${"A".repeat(43)}`,
    });
    expect(res.status).toBe(401);
  });

  it("AC-8-2 Bearer の形が違えば 401 にする", async () => {
    const { cookie } = await registerFirstPasskey("bearer-shape");
    for (const authorization of ["Basic abc", "Bearer short", "Bearer"]) {
      expect((await send("GET", "/api/session", { cookie, authorization })).status).toBe(401);
    }
  });
});
