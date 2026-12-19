import type { Context } from "hono";
import { Hono } from "hono";
import type { WriteResult } from "../board/items";
import { isLifetime } from "../domain/validation";
import type { AppEnv } from "./auth";
import { boardStub } from "./board";
import { readJson } from "./json";
import { problem } from "./problem";

/** 項目、変更の一覧、設定の API（design.md 3 章）。 */
export const itemRoutes = new Hono<AppEnv>();

export const INVALID = "本文の形が違います";

/** Board の書き込みの結果を、応答か Problem Details に変える。 */
function respond(c: Context<AppEnv>, result: WriteResult, status: 200 | 201 = 200) {
  return result.ok ? c.json(result.item, status) : writeProblem(c, result);
}

/** Board が断った理由を、Problem Details に変える。 */
export function writeProblem(c: Context, result: Extract<WriteResult, { ok: false }>) {
  switch (result.error) {
    case "too-large":
      return problem(c, 413, "テキストが上限を超えています", {
        type: "text-too-large",
        limitBytes: result.limitBytes,
      });
    case "blank":
      return problem(c, 400, "空のテキストは保存できません", { type: "blank" });
    case "invalid-id":
    case "invalid-slot":
      return problem(c, 400, INVALID, { type: result.error });
    case "not-found":
      return problem(c, 404, "項目が見つかりません", { type: "not-found" });
    case "not-text":
      return problem(c, 409, "テキストの項目ではありません", { type: "not-text" });
    case "restore-expired":
      return problem(c, 410, "元に戻せる時間を過ぎました", { type: "restore-expired" });
  }
}

itemRoutes.get("/changes", async (c) => {
  const since = Number(c.req.query("since") ?? "0");
  if (!Number.isSafeInteger(since) || since < 0) return problem(c, 400, "since の形が違います");
  return c.json(await boardStub(c.env).getChanges(since));
});

itemRoutes.post("/items", async (c) => {
  const body = await readJson(c);
  if (
    !body ||
    typeof body.id !== "string" ||
    typeof body.slot !== "number" ||
    typeof body.body !== "string" ||
    (body.lifetime !== undefined && !isLifetime(body.lifetime))
  ) {
    return problem(c, 400, INVALID);
  }
  const result = await boardStub(c.env).addText({
    id: body.id,
    slot: body.slot,
    body: body.body,
    lifetime: body.lifetime,
  });
  return respond(c, result, 201);
});

itemRoutes.patch("/items/:id", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.body !== "string") return problem(c, 400, INVALID);
  return respond(c, await boardStub(c.env).updateText({ id: c.req.param("id"), body: body.body }));
});

itemRoutes.delete("/items/:id", async (c) => {
  const result = await boardStub(c.env).deleteItem(c.req.param("id"));
  if (!result.ok) return problem(c, 404, "項目が見つかりません", { type: "not-found" });
  return c.body(null, 204);
});

itemRoutes.post("/items/:id/restore", async (c) =>
  respond(c, await boardStub(c.env).restoreItem(c.req.param("id"))),
);

itemRoutes.post("/items/:id/consume", async (c) => {
  const result = await boardStub(c.env).consumeItem(c.req.param("id"));
  if (!result.ok) return problem(c, 404, "項目が見つかりません", { type: "not-found" });
  return c.json({ consumed: result.consumed });
});

itemRoutes.get("/settings", async (c) => c.json(await boardStub(c.env).getSettings()));

itemRoutes.put("/settings", async (c) => {
  const body = await readJson(c);
  if (!body) return problem(c, 400, INVALID);
  const result = await boardStub(c.env).putSettings(body);
  if (!result.ok) {
    return problem(c, 400, "設定の値が範囲の外です", {
      type: "invalid-settings",
      errors: result.errors,
    });
  }
  return c.json(result.value);
});
