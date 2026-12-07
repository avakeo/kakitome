import type { Changes } from "../../domain/changes";
import { type SocketLike, Sync } from "../sync";

/** 画面のテストで使う Sync。通信はせず、渡した差分を返す。 */
export function fakeSync(changes: Partial<Changes> = {}) {
  const sockets: (SocketLike & { open(): void })[] = [];
  const sync = new Sync({
    fetchChanges: async () => ({ reset: false, seq: 0, items: [], deleted: [], ...changes }),
    openSocket: () => {
      const socket = {
        onopen: null as (() => void) | null,
        onmessage: null as ((data: string) => void) | null,
        onclose: null as (() => void) | null,
        close() {},
        open() {
          this.onopen?.();
        },
      };
      sockets.push(socket);
      return socket;
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  return { sync, sockets };
}
