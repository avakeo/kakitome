import { DurableObject } from "cloudflare:workers";
import type { Changes } from "../domain/changes";
import type { Settings } from "../domain/validation";
import {
  type DeleteResult,
  deleteItem,
  insertText,
  type NewText,
  readChanges,
  readSettings,
  restoreItem,
  type SettingsResult,
  type TextUpdate,
  updateText,
  type WriteResult,
  writeSettings,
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

  deleteItem(id: string): DeleteResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => deleteItem(sql, id, this.now()));
  }

  restoreItem(id: string): WriteResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => restoreItem(sql, id, this.now()));
  }

  getSettings(): Settings {
    return readSettings(this.ctx.storage.sql);
  }

  putSettings(input: unknown): SettingsResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => writeSettings(sql, input));
  }

  getChanges(since: number): Changes {
    return readChanges(this.ctx.storage.sql, since, this.now());
  }
}
