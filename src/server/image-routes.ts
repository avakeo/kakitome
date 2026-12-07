import { type Context, Hono } from "hono";
import type { WriteResult } from "../board/items";
import { IMAGE_MIMES, SNIFF_BYTES, sniffImageType } from "../domain/image-type";
import { isUlid } from "../domain/ulid";
import { isLifetime, KIB, MIB } from "../domain/validation";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { problem } from "./problem";

/** 画像の API（design.md 6 章）。 */
export const imageRoutes = new Hono<AppEnv>();

/** 縮小版の上限。長い辺 480px の WebP なので、ふつうは数十 KB に収まる。 */
export const THUMB_LIMIT_BYTES = MIB;
/** マルチパートの区切りと、項目の情報の分。 */
const FORM_OVERHEAD_BYTES = 64 * KIB;

export function imageKey(id: string, version: "original" | "thumb"): string {
  return `images/${id}/${version}`;
}

function tooLarge(c: Context<AppEnv>, limitBytes: number) {
  return problem(c, 413, "画像が上限を超えています", { type: "image-too-large", limitBytes });
}

function unsupported(c: Context<AppEnv>) {
  return problem(c, 415, "PNG・JPEG・GIF・WebP の画像だけを追加できます", {
    type: "unsupported-image",
    allowed: IMAGE_MIMES,
  });
}

/** 本文を受け取りながら大きさを数え、上限を超えたらその場で止める（Content-Length だけを信用しない）。 */
function countBytes(body: ReadableStream<Uint8Array>, cap: number) {
  const state = { exceeded: false };
  let total = 0;
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > cap) {
          state.exceeded = true;
          controller.error(new Error("本文が上限を超えた"));
        } else {
          controller.enqueue(chunk);
        }
      },
    }),
  );
  return { stream, state };
}

async function sniff(file: Blob) {
  return sniffImageType(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
}

function readMeta(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const meta: unknown = JSON.parse(value);
    if (meta === null || typeof meta !== "object") return null;
    const { id, slot, lifetime } = meta as Record<string, unknown>;
    if (typeof id !== "string" || !isUlid(id) || typeof slot !== "number") return null;
    if (lifetime !== undefined && !isLifetime(lifetime)) return null;
    return { id, slot, lifetime };
  } catch {
    return null;
  }
}

function respond(c: Context<AppEnv>, result: WriteResult) {
  if (result.ok) return c.json(result.item, 201);
  switch (result.error) {
    case "too-large":
      return tooLarge(c, result.limitBytes);
    case "unsupported-image":
      return unsupported(c);
    default:
      return problem(c, 400, "本文の形が違います", { type: result.error });
  }
}

/**
 * 画像の項目を足す。マルチパートで、項目の情報（meta）、元の版（original）、縮小版（thumb）を受け取る。
 * 大きさと形式を確かめてから R2 に置き、そのあとで Board に項目を足す（AC-3-4、AC-3-5、AC-12-3）。
 */
imageRoutes.post("/items/image", async (c) => {
  const board = boardStub(c.env);
  const { imageLimitBytes } = await board.getSettings();
  const cap = imageLimitBytes + THUMB_LIMIT_BYTES + FORM_OVERHEAD_BYTES;
  const declared = Number(c.req.header("content-length"));
  if (Number.isFinite(declared) && declared > cap) return tooLarge(c, imageLimitBytes);

  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data") || !c.req.raw.body) {
    return problem(c, 400, "本文はマルチパートで送ってください");
  }
  const counted = countBytes(c.req.raw.body, cap);
  let form: FormData;
  try {
    form = await new Response(counted.stream, { headers: { "content-type": type } }).formData();
  } catch {
    return counted.state.exceeded
      ? tooLarge(c, imageLimitBytes)
      : problem(c, 400, "本文の形が違います");
  }

  const meta = readMeta(form.get("meta"));
  const original = form.get("original");
  const thumb = form.get("thumb");
  if (!meta || !(original instanceof Blob) || !(thumb instanceof Blob)) {
    return problem(c, 400, "項目の情報、元の画像、縮小版のどれかが足りません");
  }
  if (original.size > imageLimitBytes) return tooLarge(c, imageLimitBytes);
  if (thumb.size > THUMB_LIMIT_BYTES) {
    return problem(c, 413, "縮小版が大きすぎます", {
      type: "thumb-too-large",
      limitBytes: THUMB_LIMIT_BYTES,
    });
  }

  // 拡張子や名乗った形式は信用せず、先頭のバイトで確かめる。名乗った形式と違えば断る
  const mime = await sniff(original);
  const thumbMime = await sniff(thumb);
  if (!mime || !thumbMime || (original.type !== "" && original.type !== mime)) {
    return unsupported(c);
  }

  const keys = [imageKey(meta.id, "original"), imageKey(meta.id, "thumb")];
  await Promise.all([
    c.env.IMAGES.put(keys[0] ?? "", original, { httpMetadata: { contentType: mime } }),
    c.env.IMAGES.put(keys[1] ?? "", thumb, { httpMetadata: { contentType: thumbMime } }),
  ]);
  const result = await board.addImage({ ...meta, mime, bytes: original.size });
  if (!result.ok) await c.env.IMAGES.delete(keys);
  return respond(c, result);
});

/**
 * 画像を返す。ログインは requireSession が確かめる（AC-8-3）。
 * 消した、寿命を過ぎた項目の画像は、R2 に残っていても 404 にする（AC-6-6）。
 */
imageRoutes.get("/images/:id", async (c) => {
  const id = c.req.param("id");
  const version = c.req.query("v");
  if (!isUlid(id) || (version !== "thumb" && version !== "original")) {
    return problem(c, 400, "画像の指定の形が違います");
  }
  const notFound = () => problem(c, 404, "画像が見つかりません", { type: "not-found" });
  if (!(await boardStub(c.env).imageMime(id))) return notFound();
  const object = await c.env.IMAGES.get(imageKey(id, version));
  if (!object) return notFound();
  return c.body(object.body, 200, {
    "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
    "cache-control": "private, max-age=86400",
  });
});
