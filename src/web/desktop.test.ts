import { describe, expect, it, vi } from "vitest";
import { imageUrl } from "./api";
import {
  createDesktopAccount,
  createDesktopApi,
  createDesktopImageSrc,
  createDesktopSyncDeps,
  type DesktopBridge,
  type DesktopConfig,
  type DesktopWebSocket,
} from "./desktop";

const BASE = "https://kakitome.avakeo.workers.dev";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeSocket implements DesktopWebSocket {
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
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** fetch の偽物の呼び出しを、[URL, 設定] の組として読む。 */
function call(fetch: ReturnType<typeof vi.fn>, index = 0): [string, RequestInit] {
  return fetch.mock.calls[index] as unknown as [string, RequestInit];
}

function allCalls(fetch: ReturnType<typeof vi.fn>): [string, RequestInit][] {
  return fetch.mock.calls as unknown as [string, RequestInit][];
}

function setUp(
  options: {
    fetch?: typeof fetch;
    accessToken?: DesktopBridge["accessToken"];
    createSocket?: (url: string) => DesktopWebSocket;
  } = {},
) {
  const accessToken = options.accessToken ?? vi.fn(async () => "T1");
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  const config: DesktopConfig = {
    base: BASE,
    bridge: {
      accessToken,
      isVisible: () => true,
      onVisibility: () => () => {},
      login: vi.fn(async () => {}),
      reauth: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
    },
    fetch: options.fetch ?? vi.fn(async () => json({})),
    createSocket:
      options.createSocket ??
      ((url) => {
        urls.push(url);
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      }),
    createObjectUrl: () => "blob:kakitome",
  };
  return { config, accessToken, sockets, urls };
}

describe("デスクトップの API（T-95）", () => {
  it("AC-14-4 アプリの API は、デスクトップの宛先に Bearer を付けて送る", async () => {
    const fetch = vi.fn(async () => json({ id: "01J" }));
    const { config, accessToken } = setUp({ fetch });
    const api = createDesktopApi(config);

    const result = await api.addText({ id: "01J", slot: 1, body: "こんにちは" });

    expect(result.ok).toBe(true);
    expect(accessToken).toHaveBeenCalledTimes(1);
    const [url, init] = call(fetch);
    expect(url).toBe(`${BASE}/api/items`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T1");
    expect(JSON.parse(init.body as string)).toEqual({
      id: "01J",
      slot: 1,
      body: "こんにちは",
    });
  });

  it("AC-14-4 401 のときはトークンを作り直し、1 回だけ送り直す", async () => {
    const responses = [json({}, 401), json({ id: "01J" })];
    const fetch = vi.fn(async () => responses.shift() as Response);
    const accessToken = vi.fn(async (options?: { refresh?: boolean }) =>
      options?.refresh ? "T2" : "T1",
    );
    const { config } = setUp({ fetch, accessToken });
    const api = createDesktopApi(config);

    const result = await api.addText({ id: "01J", slot: 1, body: "x" });

    expect(result.ok).toBe(true);
    expect(accessToken.mock.calls.map((call) => call[0])).toEqual([undefined, { refresh: true }]);
    const headers = allCalls(fetch).map(([, init]) => init.headers as Record<string, string>);
    expect(headers.map((header) => header.authorization)).toEqual(["Bearer T1", "Bearer T2"]);
  });

  it("AC-14-4 作り直しても 401 なら、ログインし直すよう知らせる", async () => {
    const fetch = vi.fn(async () => json({}, 401));
    const onUnauthorized = vi.fn();
    const { config } = setUp({ fetch });
    const api = createDesktopApi(config, onUnauthorized);

    const result = await api.deleteItem("01J");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem.status).toBe(401);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("AC-14-4 画像は Bearer で取って、blob: の URL にする", async () => {
    const fetch = vi.fn(
      async () => new Response(new Blob([new Uint8Array([1, 2, 3])]), { status: 200 }),
    );
    const { config } = setUp({ fetch });
    const imageSrc = createDesktopImageSrc(config);

    expect(await imageSrc("01J", "thumb")).toBe("blob:kakitome");
    const [url, init] = call(fetch);
    expect(url).toBe(`${BASE}${imageUrl("01J", "thumb")}`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T1");
  });

  it("AC-14-6 WebSocket は、チケットを取ってからチケット付きでつなぐ", async () => {
    const fetch = vi.fn(async () => json({ ticket: "TICKET", expiresIn: 30 }));
    const { config, urls, sockets } = setUp({ fetch });
    const deps = createDesktopSyncDeps(config);

    let opened = 0;
    const socket = deps.openSocket();
    socket.onopen = () => {
      opened += 1;
    };
    await flush();

    expect(urls).toEqual([`wss://kakitome.avakeo.workers.dev/api/ws?ticket=TICKET`]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = call(fetch);
    expect(url).toBe(`${BASE}/api/ws/ticket`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T1");

    sockets[0]?.open();
    expect(opened).toBe(1);
  });

  it("AC-14-13 チケットを取れないときは、つながずに閉じる", async () => {
    const fetch = vi.fn(async () => json({}, 401));
    const { config, urls } = setUp({ fetch });
    const deps = createDesktopSyncDeps(config);

    let closed = 0;
    const socket = deps.openSocket();
    socket.onclose = () => {
      closed += 1;
    };
    await flush();

    expect(closed).toBe(1);
    expect(urls).toEqual([]);
  });

  it("AC-14-13 チケットを待っている間に閉じられたら、あとからつながない", async () => {
    const fetch = vi.fn(async () => json({ ticket: "TICKET", expiresIn: 30 }));
    const { config, urls } = setUp({ fetch });
    const deps = createDesktopSyncDeps(config);

    const socket = deps.openSocket();
    socket.close();
    await flush();

    expect(urls).toEqual([]);
  });
});

describe("デスクトップの設定の操作（修正1）", () => {
  it("AC-14-10 確かめ直しは、いまの端末のセッションで app_reauth を呼ぶ", async () => {
    const sessions = [
      { id: "01JOTHER", label: "ほかの端末", createdAt: 1, lastUsedAt: 1, current: false },
      {
        id: "01JAPPSESSION",
        label: "kakitome アプリ（mac）",
        createdAt: 2,
        lastUsedAt: 2,
        current: true,
      },
    ];
    const fetch = vi.fn(async () => json(sessions));
    const { config } = setUp({ fetch });
    const account = createDesktopAccount(config);

    const result = await account.reauth();

    expect(result).toEqual({ ok: true });
    expect(config.bridge.reauth).toHaveBeenCalledWith("01JAPPSESSION");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/sessions`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer T1");
  });

  it("AC-16-8 アプリの設定の画面からも、送信用の鍵を作れる", async () => {
    const value = {
      token: "t",
      key: { id: "k1", label: "iPhone", slot: 1, createdAt: 1, lastUsedAt: null },
    };
    const fetch = vi.fn(async () => json(value, 201));
    const { config } = setUp({ fetch });
    const account = createDesktopAccount(config);

    expect(await account.createSendKey({ label: "iPhone", slot: 1 })).toEqual({ ok: true, value });
    const [url, init] = call(fetch);
    expect(url).toBe(`${BASE}/api/send-keys`);
    expect(init.method).toBe("POST");
  });

  it("AC-14-10 確かめ直しに失敗したら、理由を出す", async () => {
    const fetch = vi.fn(async () =>
      json([{ id: "01JAPPSESSION", label: "app", createdAt: 1, lastUsedAt: 1, current: true }]),
    );
    const reauth = vi.fn(async () => {
      throw "ブラウザからの戻りが時間切れになりました";
    });
    const { config } = setUp({ fetch });
    config.bridge.reauth = reauth;
    const account = createDesktopAccount(config);

    expect(await account.reauth()).toEqual({
      ok: false,
      message: "ブラウザからの戻りが時間切れになりました",
    });
  });

  it("AC-14-8 ログアウトは、サーバーのセッションを消してから、アプリが保管したトークンも消す", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const { config } = setUp({ fetch });
    const account = createDesktopAccount(config);

    expect((await account.logout()).ok).toBe(true);
    const [url] = call(fetch);
    expect(url).toBe(`${BASE}/api/auth/logout`);
    expect(config.bridge.logout).toHaveBeenCalledTimes(1);
  });

  it("AC-14-8 サーバーに届かなくても、アプリが保管したトークンは消す", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("offline");
    });
    const { config } = setUp({ fetch });
    const account = createDesktopAccount(config);

    await account.logout();
    expect(config.bridge.logout).toHaveBeenCalledTimes(1);
  });
});
