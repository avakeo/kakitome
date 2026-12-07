import { DurableObject } from "cloudflare:workers";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Changes } from "../domain/changes";
import type { Settings } from "../domain/validation";
import { issueChallenge, takeChallenge } from "./challenges";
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
import { insertCredential, normalizeLabel, resetAuth, webauthnUserId } from "./passkeys";
import { newRecoveryCodes, replaceRecoveryCodes } from "./recovery";
import { migrate } from "./schema";
import {
  findActiveSession,
  hashToken,
  insertSession,
  isTokenShape,
  newToken,
  revokeSession,
  type SessionView,
} from "./sessions";
import { nextWakeAt, sweep } from "./sweep";
import {
  type CreationOptions,
  challengeOf,
  readConfig,
  registrationOptions,
  verifyRegistration,
} from "./webauthn";

export type SetupOptionsResult =
  | { ok: true; options: CreationOptions }
  | { ok: false; error: "invalid-token" };

export type SetupVerifyResult =
  | { ok: true; recoveryCodes: string[]; token: string; session: SessionView }
  | { ok: false; error: "invalid-token" | "invalid-challenge" | "verification-failed" };

/** 項目、設定、認証の情報を持つ、ただ 1 つの Durable Object（design.md ADR-2）。 */
export class Board extends DurableObject<Env> {
  /** 今の時刻。テストで差し替える。 */
  now: () => number = () => Date.now();
  /** サーバーに入っている設定トークン。テストで差し替える。 */
  setupToken: () => string | undefined = () => this.env.SETUP_TOKEN;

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

  /**
   * セッションを作り、Cookie に入れる生のトークンを返す。サーバーには SHA-256 だけを置く。
   * ログインの処理（T-32 以降）から使う。
   */
  async createSession(label: string): Promise<{ token: string; session: SessionView }> {
    const token = newToken();
    const tokenHash = await hashToken(token);
    const session = this.ctx.storage.transactionSync(() =>
      insertSession(this.ctx.storage.sql, { tokenHash, label }, this.now()),
    );
    return { token, session };
  }

  /** トークンが有効なセッションのものなら、そのセッションを返す（AC-8-2、AC-8-4）。 */
  async authenticate(token: string): Promise<SessionView | null> {
    if (!isTokenShape(token)) return null;
    const tokenHash = await hashToken(token);
    return this.ctx.storage.transactionSync(() =>
      findActiveSession(this.ctx.storage.sql, tokenHash, this.now()),
    );
  }

  revokeSession(id: string): boolean {
    return this.ctx.storage.transactionSync(() =>
      revokeSession(this.ctx.storage.sql, id, this.now()),
    );
  }

  /** 設定トークンが正しく、まだ使っていなければ、登録のオプションを返す（AC-8-6）。 */
  async setupOptions(input: { token: string }): Promise<SetupOptionsResult> {
    const tokenHash = await this.usableSetupTokenHash(input.token);
    if (!tokenHash) return { ok: false, error: "invalid-token" };
    const sql = this.ctx.storage.sql;
    const { challenge, userId } = this.ctx.storage.transactionSync(() => ({
      challenge: issueChallenge(sql, "setup", this.now()),
      userId: webauthnUserId(sql),
    }));
    const options = await registrationOptions(readConfig(this.env), { challenge, userId });
    return { ok: true, options };
  }

  /**
   * 最初のパスキーを登録する。それまでのパスキー、セッション、回復コードは消し、項目は残す。
   * 回復コード 10 個と、確かめ直した状態のセッションを返す（AC-8-6、AC-8-7、AC-8-10）。
   */
  async setupVerify(input: {
    token: string;
    response: RegistrationResponseJSON;
    label: string;
  }): Promise<SetupVerifyResult> {
    const tokenHash = await this.usableSetupTokenHash(input.token);
    if (!tokenHash) return { ok: false, error: "invalid-token" };
    const sql = this.ctx.storage.sql;
    // 確かめる前にチャレンジを消す。確かめに失敗しても、同じチャレンジは使えない
    const challenge = challengeOf(input.response);
    const taken =
      challenge !== null &&
      this.ctx.storage.transactionSync(() => takeChallenge(sql, challenge, "setup", this.now()));
    if (!challenge || !taken) return { ok: false, error: "invalid-challenge" };

    const credential = await verifyRegistration(readConfig(this.env), input.response, challenge);
    if (!credential) return { ok: false, error: "verification-failed" };

    const recovery = await newRecoveryCodes();
    const token = newToken();
    const sessionHash = await hashToken(token);
    const label = normalizeLabel(input.label);
    return this.ctx.storage.transactionSync((): SetupVerifyResult => {
      const now = this.now();
      // 確かめている間に、同じ設定トークンで先に登録されていたら断る
      if (
        sql.exec("SELECT 1 FROM used_setup_tokens WHERE token_hash = ?", tokenHash).toArray().length
      ) {
        return { ok: false, error: "invalid-token" };
      }
      resetAuth(sql);
      insertCredential(sql, { ...credential, label }, now);
      sql.exec("INSERT INTO used_setup_tokens (token_hash) VALUES (?)", tokenHash);
      replaceRecoveryCodes(sql, recovery.hashes);
      const session = insertSession(sql, { tokenHash: sessionHash, label, reauthAt: now }, now);
      return { ok: true, recoveryCodes: recovery.codes, token, session };
    });
  }

  /** 設定トークンが入っていて、渡されたものと同じで、まだ使っていなければ、そのハッシュを返す。 */
  private async usableSetupTokenHash(token: unknown): Promise<string | null> {
    const expected = this.setupToken();
    if (!expected || typeof token !== "string" || token === "") return null;
    const [given, wanted] = await Promise.all([hashToken(token), hashToken(expected)]);
    if (given !== wanted) return null;
    const used = this.ctx.storage.sql
      .exec("SELECT 1 FROM used_setup_tokens WHERE token_hash = ?", given)
      .toArray();
    return used.length === 0 ? given : null;
  }

  getChanges(since: number): Changes {
    return readChanges(this.ctx.storage.sql, since, this.now());
  }
}
