import { DurableObject } from "cloudflare:workers";
import type { Changes } from "../domain/changes";
import {
  insertText,
  type NewText,
  readChanges,
  type TextUpdate,
  updateText,
  type WriteResult,
} from "./items";
import { migrate } from "./schema";

/** 項目、設定、認証の情報を持つ、ただ 1 つの Durable Object（design.md ADR-2）。 */
export class Board extends DurableObject<Env> {
  /** 今の時刻。テストで差し替える。 */
  now: () => number = () => Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
    });
  }

  addText(input: NewText): WriteResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => insertText(sql, input, this.now()));
  }

  updateText(input: TextUpdate): WriteResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => updateText(sql, input, this.now()));
  }

  getChanges(since: number): Changes {
    return readChanges(this.ctx.storage.sql, since, this.now());
  }
}
