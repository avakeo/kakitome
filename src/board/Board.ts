import { DurableObject } from "cloudflare:workers";
import type { Changes } from "../domain/changes";
import type { Settings } from "../domain/validation";
import {
  type ConsumeResult,
  consumeItem,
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
import { nextWakeAt, sweep } from "./sweep";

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
    return this.write((sql, now) => insertText(sql, input, now));
  }

  updateText(input: TextUpdate): WriteResult {
    return this.write((sql, now) => updateText(sql, input, now));
  }

  deleteItem(id: string): DeleteResult {
    return this.write((sql, now) => deleteItem(sql, id, now));
  }

  restoreItem(id: string): WriteResult {
    return this.write((sql, now) => restoreItem(sql, id, now));
  }

  consumeItem(id: string): ConsumeResult {
    return this.write((sql, now) => consumeItem(sql, id, now));
  }

  getSettings(): Settings {
    return readSettings(this.ctx.storage.sql);
  }

  putSettings(input: unknown): SettingsResult {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => writeSettings(sql, input));
  }

  /** 寿命が来た項目と墓石を片付け、次のアラームを入れ直す（T-24）。 */
  override async alarm(): Promise<void> {
    this.write((sql, now) => sweep(sql, now));
  }

  /** 項目を変える処理を 1 つのトランザクションで行い、次のアラームを入れ直す。 */
  private write<T>(change: (sql: SqlStorage, now: number) => T): T {
    const sql = this.ctx.storage.sql;
    const result = this.ctx.storage.transactionSync(() => change(sql, this.now()));
    this.scheduleSweep();
    return result;
  }

  private scheduleSweep(): void {
    const at = nextWakeAt(this.ctx.storage.sql);
    if (at === null) void this.ctx.storage.deleteAlarm();
    else void this.ctx.storage.setAlarm(at);
  }

  getChanges(since: number): Changes {
    return readChanges(this.ctx.storage.sql, since, this.now());
  }
}
