import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ulid } from "../domain/ulid";
import { get, ORIGIN, registerFirstPasskey } from "./test-helpers";

const MIB = 1024 * 1024;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1];

function bytes(head: number[], size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.max(size, head.length));
  out.set(head);
  return out;
}

function upload(
  cookie: string,
  parts: { meta?: unknown; original?: Blob; thumb?: Blob },
): Promise<Response> {
  const form = new FormData();
  if (parts.meta !== undefined) form.set("meta", JSON.stringify(parts.meta));
  if (parts.original) form.set("original", parts.original, "a");
  if (parts.thumb) form.set("thumb", parts.thumb, "t");
  return exports.default.fetch(`${ORIGIN}/api/items/image`, {
    method: "POST",
    headers: { cookie, origin: ORIGIN },
    body: form,
  });
}

const png = (size: number) => new Blob([bytes(PNG, size)], { type: "image/png" });

describe("画像の受け取り（T-41）", () => {
  it("AC-3-5 上限以下の画像はそのまま R2 に置き、画像の項目を足す", async () => {
    const { cookie } = await registerFirstPasskey("image-upload");
    const id = ulid(Date.now());
    const original = bytes(PNG, 2048);
    const res = await upload(cookie, {
      meta: { id, slot: 3 },
      original: new Blob([original], { type: "image/png" }),
      thumb: png(100),
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      id,
      kind: "image",
      imageMime: "image/png",
      imageBytes: 2048,
    });
    const stored = await env.IMAGES.get(`images/${id}/original`);
    expect(new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(original);
    expect(stored?.httpMetadata?.contentType).toBe("image/png");
    expect(await env.IMAGES.head(`images/${id}/thumb`)).not.toBeNull();
  });

  it("AC-3-4 PNG・JPEG・GIF・WebP 以外は 415 で断り、使える形式を返す", async () => {
    const { cookie } = await registerFirstPasskey("image-unsupported");
    const id = ulid(Date.now());
    const svg = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" });
    const res = await upload(cookie, { meta: { id, slot: 0 }, original: svg, thumb: png(10) });

    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({
      type: "unsupported-image",
      allowed: ["image/png", "image/jpeg", "image/gif", "image/webp"],
    });
    expect(await env.IMAGES.head(`images/${id}/original`)).toBeNull();
  });

  it("AC-3-4 名乗った形式と中身が違う画像は断る", async () => {
    const { cookie } = await registerFirstPasskey("image-mismatch");
    const id = ulid(Date.now());
    const lying = new Blob([bytes(JPEG, 100)], { type: "image/png" });
    const res = await upload(cookie, { meta: { id, slot: 0 }, original: lying, thumb: png(10) });
    expect(res.status).toBe(415);
    expect(await env.IMAGES.head(`images/${id}/original`)).toBeNull();
  });

  it("AC-12-3 設定の上限を超える画像は 413 で断り、上限の大きさを返す。R2 には置かない", async () => {
    const { cookie } = await registerFirstPasskey("image-too-large");
    const settings = await (await get("/api/settings", { cookie })).json<Record<string, unknown>>();
    await exports.default.fetch(`${ORIGIN}/api/settings`, {
      method: "PUT",
      headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ ...settings, imageLimitBytes: MIB }),
    });

    const id = ulid(Date.now());
    const res = await upload(cookie, {
      meta: { id, slot: 0 },
      original: png(MIB + 1),
      thumb: png(10),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ type: "image-too-large", limitBytes: MIB });
    expect(await env.IMAGES.head(`images/${id}/original`)).toBeNull();
  });

  it("縮小版が 1MB を超えるときは断る", async () => {
    const { cookie } = await registerFirstPasskey("image-thumb-large");
    const res = await upload(cookie, {
      meta: { id: ulid(Date.now()), slot: 0 },
      original: png(100),
      thumb: png(MIB + 1),
    });
    expect(res.status).toBe(413);
  });

  it("項目の情報や画像が足りない、id が ULID の形でないときは 400", async () => {
    const { cookie } = await registerFirstPasskey("image-missing");
    const id = ulid(Date.now());
    expect((await upload(cookie, { original: png(10), thumb: png(10) })).status).toBe(400);
    expect((await upload(cookie, { meta: { id, slot: 0 }, thumb: png(10) })).status).toBe(400);
    expect((await upload(cookie, { meta: { id, slot: 0 }, original: png(10) })).status).toBe(400);
    expect(
      (await upload(cookie, { meta: { id: "../x", slot: 0 }, original: png(10), thumb: png(10) }))
        .status,
    ).toBe(400);
  });

  it("AC-8-2 ログインしていなければ 401", async () => {
    expect((await upload("", { meta: {}, original: png(10), thumb: png(10) })).status).toBe(401);
  });
});
