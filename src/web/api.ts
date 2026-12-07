import type { Changes, ItemView } from "../domain/changes";
import type { Lifetime } from "../domain/lifetime";
import type { Problem } from "./messages";
import { type SocketLike, type SyncDeps, Unauthorized } from "./sync";

export type ApiResult<T> = { ok: true; value: T } | { ok: false; problem: Problem };

/** 画面から呼ぶ API。テストでは偽物に差し替える。 */
export interface Api {
  addText(input: {
    id: string;
    slot: number;
    body: string;
    lifetime?: Lifetime | undefined;
  }): Promise<ApiResult<ItemView>>;
  updateText(id: string, body: string): Promise<ApiResult<ItemView>>;
  deleteItem(id: string): Promise<ApiResult<undefined>>;
  restoreItem(id: string): Promise<ApiResult<ItemView>>;
  consumeItem(id: string): Promise<ApiResult<{ consumed: boolean }>>;
}

const itemPath = (id: string) => `/api/items/${encodeURIComponent(id)}`;

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    return { ok: false, problem: { status: 0, type: "network" } };
  }
  if (res.status === 204) return { ok: true, value: undefined as T };
  const json: unknown = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, problem: { status: res.status, ...(json as object) } };
  return { ok: true, value: json as T };
}

export const browserApi: Api = {
  addText: (input) => request<ItemView>("POST", "/api/items", input),
  updateText: (id, body) => request<ItemView>("PATCH", itemPath(id), { body }),
  deleteItem: (id) => request<undefined>("DELETE", itemPath(id)),
  restoreItem: (id) => request<ItemView>("POST", `${itemPath(id)}/restore`, {}),
  consumeItem: (id) => request<{ consumed: boolean }>("POST", `${itemPath(id)}/consume`, {}),
};

/** 変更の一覧を取る。ログインが切れていたら Unauthorized を投げる。 */
export async function fetchChanges(since: number): Promise<Changes> {
  const res = await fetch(`/api/changes?since=${since}`);
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(`変更の一覧を取れなかった（${res.status}）`);
  return (await res.json()) as Changes;
}

/** /api/ws につなぐ。 */
export function openSocket(): SocketLike {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${scheme}://${location.host}/api/ws`);
  const socket: SocketLike = {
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

export const browserSyncDeps: SyncDeps = {
  fetchChanges,
  openSocket,
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  clearTimeout: (id) => window.clearTimeout(id),
};
