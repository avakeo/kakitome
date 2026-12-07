import { DurableObject } from "cloudflare:workers";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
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
import {
  findCredential,
  insertCredential,
  normalizeLabel,
  resetAuth,
  touchCredential,
  webauthnUserId,
} from "./passkeys";
import {
  hashRecoveryCode,
  newRecoveryCodes,
  replaceRecoveryCodes,
  useRecoveryCode,
} from "./recovery";
import { migrate } from "./schema";
import {
  findActiveSession,
  hasFreshReauth,
  hashToken,
  insertSession,
  isTokenShape,
  newToken,
  revokeSession,
  type SessionView,
} from "./sessions";
import { nextWakeAt, sweep } from "./sweep";
import { beginAttempt, resetAttempts } from "./throttle";
import {
  authenticationOptions,
  type CreationOptions,
  challengeOf,
  type RequestOptions,
  readConfig,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from "./webauthn";

export type SetupOptionsResult =
  | { ok: true; options: CreationOptions }
  | Locked
  | { ok: false; error: "invalid-token" };

export type Locked = { ok: false; error: "locked"; retryAt: number };

export type LoginResult =
  | { ok: true; token: string; session: SessionView }
  | Locked
  | { ok: false; error: "invalid-challenge" | "verification-failed" };

export type RecoveryLoginResult =
  | { ok: true; token: string; session: SessionView }
  | Locked
  | { ok: false; error: "invalid-code" };

export type ReauthRequired = { ok: false; error: "reauth-required" };

export type SetupVerifyResult =
  | { ok: true; recoveryCodes: string[]; token: string; session: SessionView }
  | Locked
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
    const tokenHash = await this.checkSetupToken(input.token);
    if (typeof tokenHash !== "string") return tokenHash;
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
    const tokenHash = await this.checkSetupToken(input.token);
    if (typeof tokenHash !== "string") return tokenHash;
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

  /** ログインのオプションを返す。チャレンジは 5 分、1 回だけ使える。 */
  async loginOptions(): Promise<{ ok: true; options: RequestOptions }> {
    const sql = this.ctx.storage.sql;
    const challenge = this.ctx.storage.transactionSync(() =>
      issueChallenge(sql, "login", this.now()),
    );
    return { ok: true, options: await authenticationOptions(readConfig(this.env), challenge) };
  }

  /** パスキーでログインし、確かめ直した状態のセッションを作る（AC-8-5、AC-8-12）。 */
  async loginVerify(input: {
    response: AuthenticationResponseJSON;
    label: string;
  }): Promise<LoginResult> {
    const sql = this.ctx.storage.sql;
    const now = this.now();
    // 失敗の数を先に増やし、チャレンジを消してから確かめる
    const start = this.ctx.storage.transactionSync(() => {
      const attempt = beginAttempt(sql, now);
      if (!attempt.ok) return attempt;
      const challenge = challengeOf(input.response);
      const taken = challenge !== null && takeChallenge(sql, challenge, "login", now);
      const credential =
        typeof input.response?.id === "string" ? findCredential(sql, input.response.id) : null;
      return { ok: true as const, challenge: taken ? challenge : null, credential };
    });
    if (!start.ok) return { ok: false, error: "locked", retryAt: start.retryAt };
    if (!start.challenge) return { ok: false, error: "invalid-challenge" };
    if (!start.credential) return { ok: false, error: "verification-failed" };

    const counter = await verifyAuthentication(
      readConfig(this.env),
      input.response,
      start.challenge,
      start.credential,
    );
    if (counter === null) return { ok: false, error: "verification-failed" };

    const credentialId = start.credential.id;
    const label = normalizeLabel(input.label);
    const issued = await this.issueSession(label, (sql, at) => {
      touchCredential(sql, credentialId, counter, at);
      resetAttempts(sql);
    });
    return { ok: true, ...issued };
  }

  /**
   * 回復コードでログインする。使った回復コードは使用済みにする。
   * ログインした直後にパスキーを足せるよう、確かめ直した状態のセッションを作る（AC-8-11、AC-8-12）。
   */
  async recoveryLogin(input: { code: string; label: string }): Promise<RecoveryLoginResult> {
    const codeHash = await hashRecoveryCode(typeof input.code === "string" ? input.code : "");
    const token = newToken();
    const tokenHash = await hashToken(token);
    const label = normalizeLabel(input.label);
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync((): RecoveryLoginResult => {
      const now = this.now();
      const attempt = beginAttempt(sql, now);
      if (!attempt.ok) return { ok: false, error: "locked", retryAt: attempt.retryAt };
      if (!useRecoveryCode(sql, codeHash, now)) return { ok: false, error: "invalid-code" };
      resetAttempts(sql);
      const session = insertSession(sql, { tokenHash, label, reauthAt: now }, now);
      return { ok: true, token, session };
    });
  }

  /** 回復コードを作り直す。前の回復コードはすべて使えなくなる（AC-8-13）。 */
  async regenerateRecoveryCodes(
    sessionId: string,
  ): Promise<{ ok: true; recoveryCodes: string[] } | ReauthRequired> {
    const recovery = await newRecoveryCodes();
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => {
      if (!hasFreshReauth(sql, sessionId, this.now())) {
        return { ok: false as const, error: "reauth-required" as const };
      }
      replaceRecoveryCodes(sql, recovery.hashes);
      return { ok: true as const, recoveryCodes: recovery.codes };
    });
  }

  /** セッションを作る。同じトランザクションで before も行う。 */
  private async issueSession(
    label: string,
    before: (sql: SqlStorage, now: number) => void,
  ): Promise<{ token: string; session: SessionView }> {
    const token = newToken();
    const tokenHash = await hashToken(token);
    const sql = this.ctx.storage.sql;
    const session = this.ctx.storage.transactionSync(() => {
      const now = this.now();
      before(sql, now);
      return insertSession(sql, { tokenHash, label, reauthAt: now }, now);
    });
    return { token, session };
  }

  /** 失敗の数を数えてから、設定トークンを確かめる。正しければ失敗の数を 0 に戻す。 */
  private async checkSetupToken(
    token: unknown,
  ): Promise<string | Locked | { ok: false; error: "invalid-token" }> {
    const attempt = this.ctx.storage.transactionSync(() =>
      beginAttempt(this.ctx.storage.sql, this.now()),
    );
    if (!attempt.ok) return { ok: false, error: "locked", retryAt: attempt.retryAt };
    const tokenHash = await this.usableSetupTokenHash(token);
    if (!tokenHash) return { ok: false, error: "invalid-token" };
    this.ctx.storage.transactionSync(() => resetAttempts(this.ctx.storage.sql));
    return tokenHash;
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
