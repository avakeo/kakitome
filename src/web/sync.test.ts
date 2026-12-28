import { describe, expect, it } from "vitest";
import type { Changes } from "../domain/changes";
import { type SocketLike, Sync, type SyncDeps, Unauthorized } from "./sync";
import { textItem } from "./test/items";

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  receive(data: unknown) {
    this.onmessage?.(JSON.stringify(data));
  }
  drop() {
    this.onclose?.();
  }
}

function setUp() {
  const calls: string[] = [];
  const sockets: FakeSocket[] = [];
  const timers: { at: number; run: () => void; id: number }[] = [];
  const delays: number[] = [];
  let clock = 0;
  let nextId = 1;
  let respond: (since: number) => Promise<Changes> = async (since) => ({
    reset: false,
    seq: since,
    items: [],
    deleted: [],
  });
  const deps: SyncDeps = {
    fetchChanges: (since) => {
      calls.push(`changes:${since}`);
      return respond(since);
    },
    openSocket: () => {
      calls.push("socket");
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    setTimeout: (run, ms) => {
      delays.push(ms);
      const id = nextId++;
      timers.push({ at: clock + ms, run, id });
      return id;
    },
    clearTimeout: (id) => {
      const index = timers.findIndex((t) => t.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
  };
  const sync = new Sync(deps);
  return {
    sync,
    calls,
    sockets,
    timers,
    delays,
    respondWith(fn: (since: number) => Promise<Changes>) {
      respond = fn;
    },
    /** ms だけ時計を進め、時刻が来たタイマーを動かす。 */
    async advance(ms: number) {
      clock += ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= clock).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        due.run();
        await flush();
      }
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("同期のクライアント（T-61）", () => {
  it("AC-7-1 開いたときは since=0 で全部取り、そのあと WebSocket をつなぐ", async () => {
    const t = setUp();
    t.respondWith(async () => ({
      reset: false,
      seq: 3,
      items: [textItem({ id: "a", seq: 3 })],
      deleted: [],
    }));
    await t.sync.start();
    expect(t.calls).toEqual(["changes:0", "socket"]);
    expect(t.sync.state.items.map((i) => i.id)).toEqual(["a"]);
    expect(t.sync.state.seq).toBe(3);
  });

  it("AC-7-2 changed の番号が手元より新しいときだけ、手元の番号から差分を取る", async () => {
    const t = setUp();
    t.respondWith(async (since) => ({
      reset: false,
      seq: Math.max(since, 5),
      items: [],
      deleted: [],
    }));
    await t.sync.start();
    t.sockets[0]?.open();
    await flush();
    t.calls.length = 0;

    t.sockets[0]?.receive({ type: "changed", seq: 5 });
    await flush();
    expect(t.calls).toEqual([]);

    t.respondWith(async () => ({ reset: false, seq: 6, items: [], deleted: [] }));
    t.sockets[0]?.receive({ type: "changed", seq: 6 });
    await flush();
    expect(t.calls).toEqual(["changes:5"]);
  });

  it("AC-7-6 差分は、消えた id を消して届いた項目を上書きし、reset なら全部入れ替える", async () => {
    const t = setUp();
    t.respondWith(async () => ({
      reset: false,
      seq: 2,
      items: [textItem({ id: "a", body: "1" }), textItem({ id: "b" })],
      deleted: [],
    }));
    await t.sync.start();

    t.respondWith(async () => ({
      reset: false,
      seq: 4,
      items: [textItem({ id: "a", body: "2" })],
      deleted: ["b"],
    }));
    await t.sync.refresh();
    expect(t.sync.state.items.map((i) => [i.id, i.body])).toEqual([["a", "2"]]);

    t.respondWith(async () => ({
      reset: true,
      seq: 9,
      items: [textItem({ id: "c" })],
      deleted: [],
    }));
    await t.sync.refresh();
    expect(t.sync.state.items.map((i) => i.id)).toEqual(["c"]);
    expect(t.sync.state.seq).toBe(9);
  });

  it("AC-7-3 AC-10-2 裏に回したら WebSocket を切り、つなぎ直しのタイマーも止め、通信しない", async () => {
    const t = setUp();
    await t.sync.start();
    t.sockets[0]?.open();
    t.sync.hide();
    expect(t.sockets[0]?.closed).toBe(true);

    // つなぎ直しを待っているときに裏に回したら、そのタイマーも止める
    await t.sync.show();
    t.sockets[1]?.drop();
    expect(t.timers).toHaveLength(1);
    t.sync.hide();
    expect(t.timers).toHaveLength(0);
    t.calls.length = 0;
    await t.advance(60_000);
    expect(t.calls).toEqual([]);
  });

  it("AC-7-4 画面に戻ったら、まず最新を取りに行き、それから WebSocket をつなぎ直す", async () => {
    const t = setUp();
    t.respondWith(async (since) => ({ reset: false, seq: since + 1, items: [], deleted: [] }));
    await t.sync.start();
    t.sync.hide();
    t.calls.length = 0;

    await t.sync.show();
    expect(t.calls).toEqual(["changes:1", "socket"]);
  });

  it("AC-7-5 切れたら「つながっていません」にし、1、2、4、8 秒…最大 30 秒の間をあけてつなぎ直す", async () => {
    const t = setUp();
    await t.sync.start();
    t.sockets[0]?.open();
    await flush();
    expect(t.sync.state.connected).toBe(true);

    for (let i = 0; i < 7; i++) {
      t.sockets.at(-1)?.drop();
      expect(t.sync.state.connected).toBe(false);
      await t.advance(t.delays.at(-1) ?? 0);
    }
    expect(t.delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(t.sockets.length).toBe(8);
  });

  it("AC-7-5 つながったら表示を消し、最新を取りに行く", async () => {
    const t = setUp();
    await t.sync.start();
    t.sockets[0]?.drop();
    await t.advance(1000);
    t.calls.length = 0;

    t.sockets[1]?.open();
    await flush();
    expect(t.sync.state.connected).toBe(true);
    expect(t.calls).toEqual(["changes:0"]);
  });

  it("AC-9-3 オフラインで開いて取りに行けないときは「つながっていません」のままで、あとでつなぎ直す", async () => {
    const t = setUp();
    t.respondWith(async () => {
      throw new TypeError("Failed to fetch");
    });
    await t.sync.start();
    expect(t.sync.state.connected).toBe(false);
    expect(t.calls).toEqual(["changes:0"]);
    expect(t.timers).toHaveLength(1);
  });

  it("ログインが切れていたら、つなぎ直さずに知らせる", async () => {
    const t = setUp();
    let unauthorized = false;
    t.sync.onUnauthorized = () => {
      unauthorized = true;
    };
    t.respondWith(async () => {
      throw new Unauthorized();
    });
    await t.sync.start();
    expect(unauthorized).toBe(true);
    expect(t.timers).toHaveLength(0);
    expect(t.calls).toEqual(["changes:0"]);
  });

  it("AC-13-2 無効にされたあと、つなぎ直しに失敗したら差分を取りにいき、401 ならつなぎ直さずに知らせる", async () => {
    const t = setUp();
    let unauthorized = false;
    t.sync.onUnauthorized = () => {
      unauthorized = true;
    };
    await t.sync.start();
    t.sockets[0]?.open();
    await flush();

    // ほかの端末から無効にされ、サーバーが WebSocket を切る
    t.respondWith(async () => {
      throw new Unauthorized();
    });
    t.sockets[0]?.drop();
    await t.advance(1000);
    t.calls.length = 0;
    // つなぎ直しは 401 で断られ、開かないまま閉じる
    t.sockets[1]?.drop();
    await flush();

    expect(t.calls).toEqual(["changes:0"]);
    expect(unauthorized).toBe(true);
    expect(t.timers).toHaveLength(0);
  });

  it("AC-7-5 つなぎ直しに失敗しても、差分が取れればそのままつなぎ直しを続ける", async () => {
    const t = setUp();
    await t.sync.start();
    t.sockets[0]?.drop();
    await flush();
    expect(t.delays).toEqual([1000]);
    expect(t.timers).toHaveLength(1);
  });
});
