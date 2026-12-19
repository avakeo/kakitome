import { DurableObject } from "cloudflare:workers";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  ACCESS_TOKEN_TTL_MS,
  ACCESS_TOKEN_TTL_SECONDS,
  type AppDevice,
  appSessionLabel,
  isAppDevice,
  isLoopbackPort,
  isPkceValue,
  pkceChallenge,
} from "../domain/app-auth";
import type { Changes } from "../domain/changes";
import type { Settings } from "../domain/validation";
import { insertAppCode, takeAppCode } from "./app-codes";
import { issueChallenge, takeChallenge } from "./challenges";
import { imageKeys } from "./image-keys";
import {
  type ConsumeResult,
  consumeItem,
  currentSeq,
  type DeleteResult,
  deleteItem,
  findAliveImageMime,
  insertImage,
  insertText,
  isSlot,
  type NewImage,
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
  credentialDescriptors,
  type DeletePasskeyError,
  deleteCredential,
  findCredential,
  insertCredential,
  listCredentials,
  normalizeLabel,
  type PasskeyView,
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
  insertSendKey,
  listActiveSendKeys,
  revokeSendKey,
  type SendKeyView,
  sendKeyLabel,
  useSendKey,
} from "./send-keys";
import {
  findActiveSession,
  findActiveSessionById,
  findAppSessionByRefresh,
  findUsedRefreshToken,
  hasFreshReauth,
  hashToken,
  insertSession,
  isActiveAppSession,
  isActiveSession,
  isTokenShape,
  listActiveSessions,
  markReauth,
  newToken,
  revokeSession,
  rotateAppTokens,
  type SessionKind,
  type SessionListItem,
  type SessionView,
} from "./sessions";
import {
  attachmentOf,
  CLOSE_POLICY,
  CLOSE_SESSION_ENDED,
  CLOSE_TOO_MANY,
  MAX_SOCKETS_PER_SESSION,
  SESSION_HEADER,
  type SocketAttachment,
  sessionTag,
} from "./sockets";
import { markImagesRemoved, nextWakeAt, sweep } from "./sweep";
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
import { insertWsTicket, takeWsTicket as takeWsTicketRow } from "./ws-tickets";

export type SetupOptionsResult =
  | { ok: true; options: CreationOptions }
  | Locked
  | { ok: false; error: "invalid-token" };

/** R2 の delete は 1 回に 1,000 キーまで。1 つの画像は 2 キー。 */
const R2_DELETE_BATCH = 500;

/** 設定トークンの最低の長さ。openssl rand -base64 32 で作ると 44 文字になる。 */
export const MIN_SETUP_TOKEN_LENGTH = 32;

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

export type CreateSendKeyResult =
  | { ok: true; token: string; key: SendKeyView }
  | ReauthRequired
  | { ok: false; error: "invalid-label" | "invalid-slot" | "too-many" };

export type AppTokens = { accessToken: string; refreshToken: string; expiresIn: number };

export type AppAuthorizeOptionsResult =
  | { ok: true; options: RequestOptions }
  | Locked
  | { ok: false; error: "invalid-request" };

export type AppAuthorizeVerifyResult =
  | { ok: true; code: string }
  | Locked
  | { ok: false; error: "invalid-request" | "invalid-challenge" | "verification-failed" };

export type AppTokenResult =
  | { ok: true; tokens: AppTokens }
  | { ok: true; reauthenticated: true }
  | { ok: false; error: "invalid-request" | "invalid-code" };

export type AppRefreshResult =
  | { ok: true; tokens: AppTokens }
  | { ok: false; error: "invalid-request" | "invalid-token" };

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
    // ping には、Board を起こさずに pong を返す（hibernation のまま。T-52）
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /**
   * WebSocket の接続を hibernation で受ける。Worker がログインと Origin を確かめてから呼ぶ。
   * ここでもセッションが有効かを確かめ、添付データにセッション ID と期限を入れる（design.md 8 章）。
   * 1 つのセッションで 5 本を超えたら、一番古い接続を切る。
   */
  override async fetch(request: Request): Promise<Response> {
    const sessionId = request.headers.get(SESSION_HEADER) ?? "";
    const now = this.now();
    const session = findActiveSessionById(this.ctx.storage.sql, sessionId, now);
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket" || !session) {
      return new Response(null, { status: session ? 426 : 401 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [sessionTag(session.id)]);
    const attachment: SocketAttachment = {
      sessionId: session.id,
      expiresAt: session.expiresAt,
      connectedAt: now,
    };
    server.serializeAttachment(attachment);

    const sockets = this.ctx.getWebSockets(sessionTag(session.id));
    const extra = sockets.length - MAX_SOCKETS_PER_SESSION;
    if (extra > 0) {
      const oldest = sockets
        .filter((ws) => ws !== server)
        .sort((a, b) => (attachmentOf(a)?.connectedAt ?? 0) - (attachmentOf(b)?.connectedAt ?? 0))
        .slice(0, extra);
      for (const ws of oldest) ws.close(CLOSE_TOO_MANY, "too many connections");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 端末から送ってよいのは ping だけ（自動で返す）。ほかのメッセージが来たら切る。 */
  override async webSocketMessage(ws: WebSocket): Promise<void> {
    ws.close(CLOSE_POLICY, "unexpected message");
  }

  addText(input: NewText): WriteResult {
    return this.write((sql, now) => insertText(sql, input, now));
  }

  addImage(input: NewImage): WriteResult {
    return this.write((sql, now) => insertImage(sql, input, now));
  }

  /** 画像を返してよいか。生きている画像の項目なら、その形式を返す。 */
  imageMime(id: string): string | null {
    return findAliveImageMime(this.ctx.storage.sql, id, this.now());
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
    const sql = this.ctx.storage.sql;
    const before = currentSeq(sql);
    const images = this.ctx.storage.transactionSync(() => sweep(sql, this.now()));
    this.notifyIfChanged(before);
    // R2 から消し終えてから印を付ける。R2 で失敗したら例外のままにし、アラームの再試行に任せる
    for (let i = 0; i < images.length; i += R2_DELETE_BATCH) {
      const batch = images.slice(i, i + R2_DELETE_BATCH);
      await this.env.IMAGES.delete(batch.flatMap(imageKeys));
      this.ctx.storage.transactionSync(() => markImagesRemoved(sql, batch));
    }
    this.scheduleSweep();
  }

  /** 項目を変える処理を 1 つのトランザクションで行い、次のアラームを入れ直す。 */
  private write<T>(change: (sql: SqlStorage, now: number) => T): T {
    const sql = this.ctx.storage.sql;
    const before = currentSeq(sql);
    const result = this.ctx.storage.transactionSync(() => change(sql, this.now()));
    this.scheduleSweep();
    this.notifyIfChanged(before);
    return result;
  }

  /** 番号が進んでいたら、つながっている端末に知らせる。 */
  private notifyIfChanged(before: number): void {
    const seq = currentSeq(this.ctx.storage.sql);
    if (seq !== before) this.notify(seq);
  }

  /**
   * つながっている端末に、変わったことと番号だけを送る。中身は送らない（ADR-5、AC-7-2）。
   * 送るたびにセッションの期限を確かめ、過ぎた接続は切る。
   */
  private notify(seq: number): void {
    const message = JSON.stringify({ type: "changed", seq });
    const now = this.now();
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = attachmentOf(ws);
      if (!attachment || now >= attachment.expiresAt) {
        ws.close(CLOSE_SESSION_ENDED, "session ended");
        continue;
      }
      try {
        ws.send(message);
      } catch {
        // 送れない接続は、閉じかけている。次の知らせのときに片付く
      }
    }
  }

  /** そのセッションの接続を切る（ログアウト、無効化。AC-8-14、AC-13-2）。null ならすべて切る。 */
  private closeSockets(sessionId: string | null): void {
    const sockets =
      sessionId === null ? this.ctx.getWebSockets() : this.ctx.getWebSockets(sessionTag(sessionId));
    for (const ws of sockets) ws.close(CLOSE_SESSION_ENDED, "session ended");
  }

  private scheduleSweep(): void {
    const at = nextWakeAt(this.ctx.storage.sql);
    if (at === null) void this.ctx.storage.deleteAlarm();
    else void this.ctx.storage.setAlarm(at);
  }

  /**
   * セッションを作り、Cookie に入れる生のトークンを返す。サーバーには SHA-256 だけを置く。
   * ログインの処理は issueSession を使う。これは確かめ直していないセッションを作るテストで使う。
   * RPC は Worker からしか呼べないので、外から直接セッションを作られることはない。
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
  /** kind は、トークンの届き方（Cookie ならブラウザ、Bearer ならアプリ）。違う種類のセッションは通さない。 */
  async authenticate(token: string, kind?: SessionKind): Promise<SessionView | null> {
    if (!isTokenShape(token)) return null;
    const tokenHash = await hashToken(token);
    return this.ctx.storage.transactionSync(() =>
      findActiveSession(this.ctx.storage.sql, tokenHash, this.now(), kind),
    );
  }

  /** セッションを無効にし、その端末の WebSocket を切る（ログアウト。AC-8-14）。 */
  revokeSession(id: string): boolean {
    const revoked = this.ctx.storage.transactionSync(() =>
      revokeSession(this.ctx.storage.sql, id, this.now()),
    );
    this.closeSockets(id);
    return revoked;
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
    const result = this.ctx.storage.transactionSync((): SetupVerifyResult => {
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
    // 登録し直したら、それまでのセッションの接続はすべて切る（AC-8-7）
    if (result.ok) this.closeSockets(null);
    return result;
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
    // 失敗の数を先に増やしてから確かめる
    const attempt = this.ctx.storage.transactionSync(() =>
      beginAttempt(this.ctx.storage.sql, this.now()),
    );
    if (!attempt.ok) return { ok: false, error: "locked", retryAt: attempt.retryAt };
    const verified = await this.verifyAssertion(input.response, "login");
    if (!verified.ok) return verified;

    const { credentialId, counter } = verified;
    const label = normalizeLabel(input.label);
    const issued = await this.issueSession(label, (sql, at) => {
      touchCredential(sql, credentialId, counter, at);
      resetAttempts(sql);
    });
    return { ok: true, ...issued };
  }

  /** アプリのログインか、確かめ直しか。確かめ直しは、有効なアプリのセッションが要る（T-93）。 */
  private appLoginPurpose(input: {
    purpose?: unknown;
    sessionId?: unknown;
  }): { purpose: "login" | "reauth"; sessionId: string | null } | null {
    const purpose = input.purpose ?? "login";
    if (purpose === "login") return { purpose: "login", sessionId: null };
    if (purpose !== "reauth") return null;
    if (typeof input.sessionId !== "string") return null;
    if (!isActiveAppSession(this.ctx.storage.sql, input.sessionId, this.now())) return null;
    return { purpose: "reauth", sessionId: input.sessionId };
  }

  /** アプリのログインのオプションを返す。パスキーで確かめる（AC-14-7）。 */
  async appAuthorizeOptions(input: {
    port: unknown;
    codeChallenge: unknown;
    device: unknown;
    purpose?: unknown;
    sessionId?: unknown;
  }): Promise<AppAuthorizeOptionsResult> {
    const purpose = this.appLoginPurpose(input);
    if (
      !purpose ||
      !isLoopbackPort(input.port) ||
      !isPkceValue(input.codeChallenge) ||
      !isAppDevice(input.device)
    ) {
      return { ok: false, error: "invalid-request" };
    }
    const sql = this.ctx.storage.sql;
    const challenge = this.ctx.storage.transactionSync(() =>
      issueChallenge(sql, "app-login", this.now()),
    );
    return { ok: true, options: await authenticationOptions(readConfig(this.env), challenge) };
  }

  /**
   * アプリのログインでパスキーを確かめ、1 回だけ使える認可コードを返す（AC-14-7）。
   * ブラウザでログイン済みでも、ここではパスキーの応答が要る。
   */
  async appAuthorizeVerify(input: {
    port: unknown;
    codeChallenge: unknown;
    device: unknown;
    purpose?: unknown;
    sessionId?: unknown;
    response: AuthenticationResponseJSON;
  }): Promise<AppAuthorizeVerifyResult> {
    const purpose = this.appLoginPurpose(input);
    if (
      !purpose ||
      !isLoopbackPort(input.port) ||
      !isPkceValue(input.codeChallenge) ||
      !isAppDevice(input.device)
    ) {
      return { ok: false, error: "invalid-request" };
    }
    const attempt = this.ctx.storage.transactionSync(() =>
      beginAttempt(this.ctx.storage.sql, this.now()),
    );
    if (!attempt.ok) return { ok: false, error: "locked", retryAt: attempt.retryAt };
    const verified = await this.verifyAssertion(input.response, "app-login");
    if (!verified.ok) return verified;

    const code = newToken();
    const codeHash = await hashToken(code);
    const device: AppDevice = input.device;
    const accepted = this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const now = this.now();
      // パスキーを確かめている間に、セッションが無効になったかもしれない
      if (
        purpose.purpose === "reauth" &&
        (!purpose.sessionId || !isActiveAppSession(sql, purpose.sessionId, now))
      ) {
        return false;
      }
      touchCredential(sql, verified.credentialId, verified.counter, now);
      resetAttempts(sql);
      insertAppCode(
        sql,
        {
          codeHash,
          codeChallenge: input.codeChallenge as string,
          port: input.port as number,
          device,
          purpose: purpose.purpose,
          sessionId: purpose.sessionId,
        },
        now,
      );
      return true;
    });
    if (!accepted) return { ok: false, error: "invalid-request" };
    return { ok: true, code };
  }

  /** 認可コードと PKCE の検証値を、アクセストークンとリフレッシュトークンに換える（AC-14-7）。 */
  async exchangeAppCode(input: { code: string; verifier: string }): Promise<AppTokenResult> {
    if (!isTokenShape(input.code) || !isPkceValue(input.verifier)) {
      return { ok: false, error: "invalid-request" };
    }
    const accessToken = newToken();
    const refreshToken = newToken();
    const [codeHash, challenge, tokenHash, refreshTokenHash] = await Promise.all([
      hashToken(input.code),
      pkceChallenge(input.verifier),
      hashToken(accessToken),
      hashToken(refreshToken),
    ]);
    const sql = this.ctx.storage.sql;
    const accepted = this.ctx.storage.transactionSync((): "tokens" | "reauth" | null => {
      const now = this.now();
      const appCode = takeAppCode(sql, codeHash, now);
      // 検証値が違っても、コードは使用済みにする
      if (!appCode || appCode.codeChallenge !== challenge) return null;
      if (appCode.purpose === "reauth") {
        // 確かめ直しでは新しいトークンを作らず、そのセッションの時刻だけを進める
        if (!appCode.sessionId || !isActiveAppSession(sql, appCode.sessionId, now)) return null;
        markReauth(sql, appCode.sessionId, now);
        return "reauth";
      }
      insertSession(
        sql,
        {
          tokenHash,
          label: appSessionLabel(appCode.device),
          reauthAt: now,
          kind: "app",
          refreshTokenHash,
          accessExpiresAt: now + ACCESS_TOKEN_TTL_MS,
        },
        now,
      );
      return "tokens";
    });
    if (accepted === null) return { ok: false, error: "invalid-code" };
    if (accepted === "reauth") return { ok: true, reauthenticated: true };
    return {
      ok: true,
      tokens: { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    };
  }

  /**
   * リフレッシュトークンで、アクセストークンとリフレッシュトークンを作り直す（AC-14-9）。
   * 使い終わったリフレッシュトークンがまた来たら、盗まれたとみなしてセッションごと無効にする。
   */
  async refreshAppTokens(refreshToken: string): Promise<AppRefreshResult> {
    if (!isTokenShape(refreshToken)) return { ok: false, error: "invalid-request" };
    const oldRefreshTokenHash = await hashToken(refreshToken);
    const accessToken = newToken();
    const nextRefreshToken = newToken();
    const [tokenHash, refreshTokenHash] = await Promise.all([
      hashToken(accessToken),
      hashToken(nextRefreshToken),
    ]);
    const sql = this.ctx.storage.sql;
    const result = this.ctx.storage.transactionSync(
      (): { ok: true } | { ok: false; revokedSessionId: string | null } => {
        const now = this.now();
        const session = findAppSessionByRefresh(sql, oldRefreshTokenHash, now);
        if (session) {
          const rotated = rotateAppTokens(
            sql,
            {
              sessionId: session.id,
              oldRefreshTokenHash,
              tokenHash,
              refreshTokenHash,
              accessExpiresAt: now + ACCESS_TOKEN_TTL_MS,
            },
            now,
          );
          return rotated ? { ok: true } : { ok: false, revokedSessionId: null };
        }
        // 使い終わったものなら、盗まれたとみなしてセッションごと無効にする
        const reusedSessionId = findUsedRefreshToken(sql, oldRefreshTokenHash);
        if (reusedSessionId) {
          revokeSession(sql, reusedSessionId, now);
          return { ok: false, revokedSessionId: reusedSessionId };
        }
        return { ok: false, revokedSessionId: null };
      },
    );
    if (!result.ok) {
      if (result.revokedSessionId) this.closeSockets(result.revokedSessionId);
      return { ok: false, error: "invalid-token" };
    }
    return {
      ok: true,
      tokens: { accessToken, refreshToken: nextRefreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    };
  }

  /** WebSocket のチケットを作る（T-92）。30 秒だけ有効で、1 回だけ使える。 */
  async issueWsTicket(sessionId: string): Promise<string> {
    const ticket = newToken();
    const ticketHash = await hashToken(ticket);
    this.ctx.storage.transactionSync(() => {
      insertWsTicket(this.ctx.storage.sql, { ticketHash, sessionId }, this.now());
    });
    return ticket;
  }

  /** チケットを使い、結び付けたセッションの ID を返す。期限切れ、使い終わったものなら null。 */
  async takeWsTicket(ticket: string): Promise<string | null> {
    if (!isTokenShape(ticket)) return null;
    const ticketHash = await hashToken(ticket);
    return this.ctx.storage.transactionSync(() =>
      takeWsTicketRow(this.ctx.storage.sql, ticketHash, this.now()),
    );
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

  /** 確かめ直しのオプションを返す。 */
  async reauthOptions(): Promise<{ ok: true; options: RequestOptions }> {
    const sql = this.ctx.storage.sql;
    const challenge = this.ctx.storage.transactionSync(() =>
      issueChallenge(sql, "reauth", this.now()),
    );
    return { ok: true, options: await authenticationOptions(readConfig(this.env), challenge) };
  }

  /** パスキーで確かめ直し、そのセッションの確かめ直した時刻を今にする（AC-8-8）。 */
  async reauthVerify(input: {
    sessionId: string;
    response: AuthenticationResponseJSON;
  }): Promise<{ ok: true } | { ok: false; error: "invalid-challenge" | "verification-failed" }> {
    const verified = await this.verifyAssertion(input.response, "reauth");
    if (!verified.ok) return verified;
    const sql = this.ctx.storage.sql;
    const marked = this.ctx.storage.transactionSync(() => {
      const now = this.now();
      touchCredential(sql, verified.credentialId, verified.counter, now);
      return markReauth(sql, input.sessionId, now);
    });
    return marked ? { ok: true } : { ok: false, error: "verification-failed" };
  }

  listPasskeys(): PasskeyView[] {
    return listCredentials(this.ctx.storage.sql);
  }

  /** パスキーを足すオプションを返す。直近 5 分以内に確かめ直したセッションだけ（AC-8-8）。 */
  async addPasskeyOptions(
    sessionId: string,
  ): Promise<{ ok: true; options: CreationOptions } | ReauthRequired> {
    const sql = this.ctx.storage.sql;
    const prepared = this.ctx.storage.transactionSync(() => {
      const now = this.now();
      if (!hasFreshReauth(sql, sessionId, now)) return null;
      return {
        challenge: issueChallenge(sql, "add-passkey", now),
        userId: webauthnUserId(sql),
        exclude: credentialDescriptors(sql),
      };
    });
    if (!prepared) return { ok: false, error: "reauth-required" };
    return { ok: true, options: await registrationOptions(readConfig(this.env), prepared) };
  }

  /** パスキーを足す。確かめ終わったときにも、5 分以内に確かめ直したセッションかを見る（AC-8-8）。 */
  async addPasskeyVerify(input: {
    sessionId: string;
    response: RegistrationResponseJSON;
    label: string;
  }): Promise<
    | { ok: true }
    | ReauthRequired
    | { ok: false; error: "invalid-challenge" | "verification-failed" }
  > {
    const sql = this.ctx.storage.sql;
    const challenge = challengeOf(input.response);
    const start = this.ctx.storage.transactionSync(() => {
      const now = this.now();
      if (!hasFreshReauth(sql, input.sessionId, now)) return "reauth-required" as const;
      return challenge !== null && takeChallenge(sql, challenge, "add-passkey", now);
    });
    if (start === "reauth-required") return { ok: false, error: start };
    if (!start || !challenge) return { ok: false, error: "invalid-challenge" };

    const credential = await verifyRegistration(readConfig(this.env), input.response, challenge);
    if (!credential) return { ok: false, error: "verification-failed" };
    const label = normalizeLabel(input.label);
    return this.ctx.storage.transactionSync(() => {
      const now = this.now();
      if (!hasFreshReauth(sql, input.sessionId, now)) {
        return { ok: false as const, error: "reauth-required" as const };
      }
      if (findCredential(sql, credential.id)) {
        return { ok: false as const, error: "verification-failed" as const };
      }
      insertCredential(sql, { ...credential, label }, now);
      return { ok: true as const };
    });
  }

  /** パスキーを消す。5 分以内に確かめ直したセッションだけができ、最後の 1 つは消せない（AC-8-8、AC-8-9）。 */
  deletePasskey(
    sessionId: string,
    id: string,
  ): { ok: true } | ReauthRequired | { ok: false; error: DeletePasskeyError } {
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync(() => {
      if (!hasFreshReauth(sql, sessionId, this.now())) {
        return { ok: false as const, error: "reauth-required" as const };
      }
      const error = deleteCredential(sql, id);
      return error ? { ok: false as const, error } : { ok: true as const };
    });
  }

  /** ログインの応答の、チャレンジと署名を確かめる。チャレンジは確かめる前に消す。 */
  private async verifyAssertion(
    response: AuthenticationResponseJSON,
    purpose: "login" | "reauth" | "app-login",
  ): Promise<
    | { ok: true; credentialId: string; counter: number }
    | { ok: false; error: "invalid-challenge" | "verification-failed" }
  > {
    const sql = this.ctx.storage.sql;
    const challenge = challengeOf(response);
    const start = this.ctx.storage.transactionSync(() => ({
      taken: challenge !== null && takeChallenge(sql, challenge, purpose, this.now()),
      credential: typeof response?.id === "string" ? findCredential(sql, response.id) : null,
    }));
    if (!start.taken || !challenge) return { ok: false, error: "invalid-challenge" };
    if (!start.credential) return { ok: false, error: "verification-failed" };
    const counter = await verifyAuthentication(
      readConfig(this.env),
      response,
      challenge,
      start.credential,
    );
    if (counter === null) return { ok: false, error: "verification-failed" };
    return { ok: true, credentialId: start.credential.id, counter };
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
    // 短い設定トークンは総当たりに弱いので、入っていても使わない
    if (!expected || expected.length < MIN_SETUP_TOKEN_LENGTH) return null;
    if (typeof token !== "string" || token === "") return null;
    const [given, wanted] = await Promise.all([hashToken(token), hashToken(expected)]);
    if (given !== wanted) return null;
    const used = this.ctx.storage.sql
      .exec("SELECT 1 FROM used_setup_tokens WHERE token_hash = ?", given)
      .toArray();
    return used.length === 0 ? given : null;
  }

  listSessions(currentId: string): SessionListItem[] {
    return listActiveSessions(this.ctx.storage.sql, currentId, this.now());
  }

  /**
   * セッションを無効にする。ほかの端末のものは、直近 5 分以内に確かめ直したセッションだけができる。
   * 自分自身のものはログアウトと同じなので、確かめ直さなくてよい（AC-13-2、AC-13-3）。
   */
  revokeOtherSession(
    sessionId: string,
    targetId: string,
  ): { ok: true } | ReauthRequired | { ok: false; error: "not-found" } {
    const sql = this.ctx.storage.sql;
    const result = this.ctx.storage.transactionSync(() => {
      const now = this.now();
      if (targetId !== sessionId && !hasFreshReauth(sql, sessionId, now)) {
        return { ok: false as const, error: "reauth-required" as const };
      }
      if (!isActiveSession(sql, targetId, now)) {
        return { ok: false as const, error: "not-found" as const };
      }
      revokeSession(sql, targetId, now);
      return { ok: true as const };
    });
    if (result.ok) this.closeSockets(targetId);
    return result;
  }

  /**
   * 送信用の鍵を作り、生の鍵を 1 回だけ返す。直近 5 分以内に確かめ直したセッションだけができる
   * （AC-16-8、AC-16-12）。
   */
  async createSendKey(
    sessionId: string,
    input: { label: unknown; slot: unknown },
  ): Promise<CreateSendKeyResult> {
    const label = sendKeyLabel(input.label);
    if (label === null) return { ok: false, error: "invalid-label" };
    const slot = input.slot;
    if (!isSlot(slot)) return { ok: false, error: "invalid-slot" };
    const token = newToken();
    const tokenHash = await hashToken(token);
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync((): CreateSendKeyResult => {
      const now = this.now();
      if (!hasFreshReauth(sql, sessionId, now)) return { ok: false, error: "reauth-required" };
      const key = insertSendKey(sql, { tokenHash, label, slot }, now);
      return key ? { ok: true, token, key } : { ok: false, error: "too-many" };
    });
  }

  /** 送信用の鍵が有効なら、鍵の ID と送る先のスロットを返す（AC-16-9）。 */
  async authenticateSendKey(token: string): Promise<{ id: string; slot: number } | null> {
    if (!isTokenShape(token)) return null;
    const tokenHash = await hashToken(token);
    return this.ctx.storage.transactionSync(() =>
      useSendKey(this.ctx.storage.sql, tokenHash, this.now()),
    );
  }

  listSendKeys(): SendKeyView[] {
    return listActiveSendKeys(this.ctx.storage.sql, this.now());
  }

  /** 送信用の鍵を無効にする。漏れたときにすぐ止められるよう、確かめ直しは要らない（AC-16-11）。 */
  revokeSendKey(id: string): boolean {
    return this.ctx.storage.transactionSync(() =>
      revokeSendKey(this.ctx.storage.sql, id, this.now()),
    );
  }

  getChanges(since: number): Changes {
    return readChanges(this.ctx.storage.sql, since, this.now());
  }
}
