import type { Changes } from "../domain/changes";
import { type SocketLike, type SyncDeps, Unauthorized } from "./sync";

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
