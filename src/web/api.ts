import type { Changes, ItemView } from "../domain/changes";
import type { ImageMime } from "../domain/image-type";
import type { Lifetime } from "../domain/lifetime";
import type { Settings } from "../domain/validation";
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
  addImage(input: NewImage): Promise<ApiResult<ItemView>>;
  getSettings(): Promise<ApiResult<Settings>>;
  /** 画像を取る。元の版はコピーや保存のときだけ取る（AC-10-3）。 */
  getImage(id: string, version: "original" | "thumb"): Promise<ApiResult<Blob>>;
}

export const imageUrl = (id: string, version: "original" | "thumb") =>
  `/api/images/${encodeURIComponent(id)}?v=${version}`;

export type EncodedImage = { bytes: Uint8Array; mime: ImageMime };

/** 送る画像。メタデータを取り除き、縮小版を作ったあとのもの。 */
export type NewImage = {
  id: string;
  slot: number;
  lifetime?: Lifetime | undefined;
  original: EncodedImage;
  thumb: EncodedImage;
};

function imageForm(input: NewImage): FormData {
  const form = new FormData();
  const meta = {
    id: input.id,
    slot: input.slot,
    ...(input.lifetime ? { lifetime: input.lifetime } : {}),
  };
  form.set("meta", JSON.stringify(meta));
  const blob = (image: EncodedImage) =>
    new Blob([new Uint8Array(image.bytes)], { type: image.mime });
  form.set("original", blob(input.original), "original");
  form.set("thumb", blob(input.thumb), "thumb");
  return form;
}

const itemPath = (id: string) => `/api/items/${encodeURIComponent(id)}`;

/** 1 回の HTTP の送り方。ブラウザは Cookie、デスクトップは Bearer を付ける（T-95）。 */
export type Send = (method: string, path: string, body?: unknown) => Promise<Response>;

/** 本文とヘッダーを作る。ブラウザとデスクトップで同じ形にする。 */
export function bodyInit(body: unknown): {
  headers: Record<string, string>;
  body: BodyInit | null;
} {
  const form = body instanceof FormData;
  return {
    headers: body === undefined || form ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : form ? body : JSON.stringify(body),
  };
}

/** API の呼び方。送り方だけを差し替えられる（design.md 14 章）。 */
export function createApi(send: Send): Api {
  async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    let res: Response;
    try {
      res = await send(method, path, body);
    } catch {
      return { ok: false, problem: { status: 0, type: "network" } };
    }
    if (res.status === 204) return { ok: true, value: undefined as T };
    const json: unknown = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, problem: { status: res.status, ...(json as object) } };
    return { ok: true, value: json as T };
  }

  return {
    addText: (input) => request<ItemView>("POST", "/api/items", input),
    updateText: (id, body) => request<ItemView>("PATCH", itemPath(id), { body }),
    deleteItem: (id) => request<undefined>("DELETE", itemPath(id)),
    restoreItem: (id) => request<ItemView>("POST", `${itemPath(id)}/restore`, {}),
    consumeItem: (id) => request<{ consumed: boolean }>("POST", `${itemPath(id)}/consume`, {}),
    addImage: (input) => request<ItemView>("POST", "/api/items/image", imageForm(input)),
    getSettings: () => request<Settings>("GET", "/api/settings"),
    getImage: async (id, version) => {
      try {
        const res = await send("GET", imageUrl(id, version));
        if (!res.ok) return { ok: false, problem: { status: res.status } };
        return { ok: true, value: await res.blob() };
      } catch {
        return { ok: false, problem: { status: 0, type: "network" } };
      }
    },
  };
}

const sendWithCookies: Send = (method, path, body) => fetch(path, { method, ...bodyInit(body) });

export const browserApi: Api = createApi(sendWithCookies);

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
