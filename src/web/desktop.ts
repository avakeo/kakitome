import type { Changes } from "../domain/changes";
import type { Account, SessionView } from "./account";
import { type Api, type ApiResult, bodyInit, createApi, type Send } from "./api";
import { type AuthResult, authMessage } from "./auth";
import type { Problem } from "./messages";
import { type SocketLike, type SyncDeps, Unauthorized } from "./sync";
import type { Visibility } from "./use-sync";

/**
 * Rust の部分とのやりとり。アクセストークンは画面には置かず、API を呼ぶ直前に受け取る。
 * 窓の表示と非表示も Rust から知らせる（AC-14-6、AC-14-13）。
 */
export type DesktopBridge = {
  /** `refresh` が true なら、サーバーに作り直してもらう。断られたら失敗する。 */
  accessToken(options?: { refresh?: boolean }): Promise<string>;
  isVisible(): boolean;
  onVisibility(listener: (visible: boolean) => void): () => void;
  /** ブラウザでパスキーを使ってログインする。終わるまで待つ（AC-14-7）。 */
  login(): Promise<void>;
  /** ブラウザで確かめ直す。sessionId は、いまのアプリのセッション（AC-14-10）。 */
  reauth(sessionId: string): Promise<void>;
  /** アプリが保管したリフレッシュトークンと、メモリのアクセストークンを消す。 */
  logout(): Promise<void>;
};

/** WebSocket のうち、デスクトップで使う部分。テストでは偽物に差し替える。 */
export type DesktopWebSocket = {
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onclose: (() => void) | null;
  close(): void;
};

export type DesktopConfig = {
  base: string;
  bridge: DesktopBridge;
  /** テストで差し替える。 */
  fetch?: typeof fetch;
  createSocket?: (url: string) => DesktopWebSocket;
  createObjectUrl?: (blob: Blob) => string;
};

/**
 * Bearer を付けて送る。401 のときは、トークンを作り直して 1 回だけ送り直す。
 * 作り直しても断られたら、ログインし直すよう知らせる（AC-14-8）。
 */
async function sendDesktop(
  config: DesktopConfig,
  method: string,
  path: string,
  body?: unknown,
  onUnauthorized?: () => void,
): Promise<Response> {
  const doFetch = config.fetch ?? fetch;
  const init = bodyInit(body);

  const sendOnce = async (refresh: boolean): Promise<Response | null> => {
    let token: string;
    try {
      token = await config.bridge.accessToken(refresh ? { refresh: true } : undefined);
    } catch {
      return null;
    }
    return doFetch(`${config.base}${path}`, {
      method,
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${token}` },
    });
  };

  let response = await sendOnce(false);
  if (response !== null && response.status === 401) response = await sendOnce(true);
  if (response === null || response.status === 401) {
    onUnauthorized?.();
    return new Response(null, { status: 401 });
  }
  return response;
}

/** デスクトップ用の API。API の宛先と Bearer を、ここでだけ足す（AC-14-4）。 */
export function createDesktopApi(config: DesktopConfig, onUnauthorized?: () => void): Api {
  const send: Send = (method, path, body) =>
    sendDesktop(config, method, path, body, onUnauthorized);
  return createApi(send);
}

/** 変更の一覧を取る。ログインが切れていたら Unauthorized を投げる。 */
async function fetchDesktopChanges(config: DesktopConfig, since: number) {
  const response = await sendDesktop(config, "GET", `/api/changes?since=${since}`);
  if (response.status === 401) throw new Unauthorized();
  if (!response.ok) throw new Error(`変更の一覧を取れなかった（${response.status}）`);
  return (await response.json()) as Changes;
}

/** 1 回だけ使える WebSocket のチケットを取る（AC-14-6）。 */
async function fetchTicket(config: DesktopConfig): Promise<string> {
  const response = await sendDesktop(config, "POST", "/api/ws/ticket");
  if (!response.ok) throw new Error(`チケットを取れなかった（${response.status}）`);
  const json = (await response.json()) as { ticket?: unknown };
  if (typeof json.ticket !== "string") throw new Error("チケットの形が違います");
  return json.ticket;
}

/** https は wss、http は ws にする。チケットは URL に付ける（ヘッダーは送れないため）。 */
function socketUrl(base: string, ticket: string): string {
  const url = new URL("/api/ws", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("ticket", ticket);
  return url.toString();
}

/** チケットを取っているあいだに、同期から先に触られても困らないようにする入れ物。 */
class PendingSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;

  private inner: DesktopWebSocket | null = null;
  private closed = false;

  get isClosed(): boolean {
    return this.closed;
  }

  attach(inner: DesktopWebSocket): void {
    this.inner = inner;
    inner.onopen = () => this.onopen?.();
    inner.onmessage = (data) => this.onmessage?.(data);
    inner.onclose = () => this.onclose?.();
    if (this.closed) inner.close();
  }

  /** チケットを取れなかったとき。つながっていないものとして閉じる。 */
  fail(): void {
    if (!this.closed) this.onclose?.();
  }

  close(): void {
    this.closed = true;
    this.inner?.close();
  }
}

function adaptSocket(ws: WebSocket): DesktopWebSocket {
  const socket: DesktopWebSocket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    close: () => ws.close(),
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.(typeof event.data === "string" ? event.data : "");
  ws.onclose = () => socket.onclose?.();
  return socket;
}

/** デスクトップ用の同期。WebSocket はチケットを取ってからつなぐ（AC-14-6）。 */
export function createDesktopSyncDeps(config: DesktopConfig): SyncDeps {
  const createSocket = config.createSocket ?? ((url) => adaptSocket(new WebSocket(url)));
  return {
    fetchChanges: (since) => fetchDesktopChanges(config, since),
    openSocket: () => {
      const socket = new PendingSocket();
      void (async () => {
        try {
          const ticket = await fetchTicket(config);
          if (socket.isClosed) return;
          socket.attach(createSocket(socketUrl(config.base, ticket)));
        } catch {
          socket.fail();
        }
      })();
      return socket;
    },
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  };
}

/** 画像を Bearer で取り、blob: の URL にする（`<img>` は Authorization を送れないため）。 */
export function createDesktopImageSrc(
  config: DesktopConfig,
): (id: string, version: "original" | "thumb") => Promise<string> {
  const api = createDesktopApi(config);
  const createObjectUrl = config.createObjectUrl ?? ((blob) => URL.createObjectURL(blob));
  return async (id, version) => {
    const result = await api.getImage(id, version);
    if (!result.ok) throw new Error("画像を取れませんでした");
    return createObjectUrl(result.value);
  };
}

/** 窓の表示と非表示を、Rust からの知らせにつなぐ（AC-14-6、AC-14-13）。 */
export function desktopVisibility(bridge: DesktopBridge): Visibility {
  return {
    isVisible: () => bridge.isVisible(),
    subscribe: (listener) => bridge.onVisibility(listener),
  };
}

/** 設定の画面から呼ぶ操作（AC-14-4、AC-14-10）。Bearer で送り、確かめ直しは Rust に任せる。 */
export function createDesktopAccount(config: DesktopConfig): Account {
  async function call<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const res = await sendDesktop(config, method, path, body);
    if (res.status === 204) return { ok: true, value: undefined as T };
    const json: unknown = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, problem: { status: res.status, ...(json as object) } };
    return { ok: true, value: json as T };
  }

  const listSessions = () => call<SessionView[]>("GET", "/api/sessions");
  // パスキーの追加と削除は、窓の中ではできない（システムのブラウザで開く。AC-14-4）
  const inBrowser: Problem = { status: 0, title: "パスキーの設定は、ブラウザで開いて行います" };

  return {
    getSettings: () => call("GET", "/api/settings"),
    putSettings: (settings) => call("PUT", "/api/settings", settings),
    listPasskeys: () => call("GET", "/api/passkeys"),
    addPasskey: async () => ({ ok: false, problem: inBrowser }),
    deletePasskey: async () => ({ ok: false, problem: inBrowser }),
    regenerateRecoveryCodes: () => call("POST", "/api/recovery-codes", {}),
    listSessions,
    revokeSession: (id) => call("DELETE", `/api/sessions/${encodeURIComponent(id)}`),
    listSendKeys: () => call("GET", "/api/send-keys"),
    createSendKey: (input) => call("POST", "/api/send-keys", input),
    revokeSendKey: (id) => call("DELETE", `/api/send-keys/${encodeURIComponent(id)}`),
    async reauth(): Promise<AuthResult> {
      const sessions = await listSessions();
      if (!sessions.ok) return { ok: false, message: authMessage(sessions.problem) };
      const current = sessions.value.find((session) => session.current);
      if (!current) return { ok: false, message: "ログインし直してください" };
      try {
        await config.bridge.reauth(current.id);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
    /** サーバーに届かなくても、アプリが保管したトークンは消す（端末にログインの情報を残さない）。 */
    async logout(): Promise<ApiResult<undefined>> {
      try {
        return await call<undefined>("POST", "/api/auth/logout", {});
      } catch {
        return { ok: false, problem: { status: 0, type: "network" } };
      } finally {
        await config.bridge.logout().catch(() => {});
      }
    },
  };
}
