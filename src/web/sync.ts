import type { Changes, ItemView } from "../domain/changes";

/** WebSocket のうち、同期で使う部分。テストでは偽物に差し替える。 */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onclose: (() => void) | null;
  close(): void;
}

export type SyncDeps = {
  fetchChanges(since: number): Promise<Changes>;
  openSocket(): SocketLike;
  setTimeout(run: () => void, ms: number): number;
  clearTimeout(id: number): void;
};

/** ログインが切れていたときに fetchChanges が投げる。 */
export class Unauthorized extends Error {
  constructor() {
    super("ログインが必要です");
  }
}

export type SyncState = {
  items: ItemView[];
  seq: number;
  /** WebSocket がつながっているか。false のあいだは「つながっていません」と出す（AC-7-5、AC-9-3）。 */
  connected: boolean;
};

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

/**
 * 同期のクライアント（design.md 4 章）。
 * 開いたときと画面に戻ったときは差分を取ってから WebSocket をつなぐ。
 * WebSocket では番号だけを受け取り、手元より新しければ差分を取りに行く。
 * 裏に回ったら WebSocket もタイマーも止める（AC-7-3、AC-10-2）。
 */
export class Sync {
  state: SyncState = { items: [], seq: 0, connected: false };
  onUnauthorized: () => void = () => {};

  private items = new Map<string, ItemView>();
  private socket: SocketLike | null = null;
  private retryTimer: number | null = null;
  private attempts = 0;
  private visible = false;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  private listeners = new Set<() => void>();

  constructor(private readonly deps: SyncDeps) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 開いたとき。 */
  start(): Promise<void> {
    return this.show();
  }

  /** 画面に戻ったとき：まず差分を取り、それから WebSocket をつなぐ（AC-7-4）。 */
  async show(): Promise<void> {
    this.visible = true;
    if (await this.refresh()) this.connect();
    else this.scheduleRetry();
  }

  /** 裏に回ったとき：WebSocket を切り、つなぎ直しのタイマーも止める。 */
  hide(): void {
    this.visible = false;
    this.cancelRetry();
    this.disconnect();
    this.setConnected(false);
  }

  /** 差分を取って手元に反映する。取れたら true。同時に呼ばれたら、終わってからもう 1 回取る。 */
  async refresh(): Promise<boolean> {
    if (this.refreshing) {
      this.refreshAgain = true;
      await this.refreshing;
      return true;
    }
    let ok = true;
    this.refreshing = (async () => {
      do {
        this.refreshAgain = false;
        try {
          this.apply(await this.deps.fetchChanges(this.state.seq));
        } catch (error) {
          ok = false;
          if (error instanceof Unauthorized) {
            this.hide();
            this.onUnauthorized();
          }
          return;
        }
      } while (this.refreshAgain);
    })();
    await this.refreshing;
    this.refreshing = null;
    return ok && this.visible;
  }

  /** 自分の書き込みの応答で受け取った項目を、すぐ画面に出す。 */
  putItem(item: ItemView): void {
    this.items.set(item.id, item);
    this.emit();
  }

  removeItem(id: string): void {
    this.items.delete(id);
    this.emit();
  }

  private apply(changes: Changes): void {
    if (changes.reset) this.items.clear();
    for (const id of changes.deleted) this.items.delete(id);
    for (const item of changes.items) this.items.set(item.id, item);
    this.state = { ...this.state, seq: changes.seq };
    this.emit();
  }

  private connect(): void {
    if (!this.visible) return;
    this.disconnect();
    const socket = this.deps.openSocket();
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      this.attempts = 0;
      this.setConnected(true);
      void this.refresh();
    };
    socket.onmessage = (data) => {
      const seq = changedSeq(data);
      if (seq !== null && seq > this.state.seq) void this.refresh();
    };
    socket.onclose = () => {
      this.socket = null;
      this.setConnected(false);
      this.scheduleRetry();
      // 開かないまま閉じたときは、ログインが切れて断られたのかもしれない。WebSocket では
      // 理由が分からないので、差分を取って確かめる。401 なら hide() がつなぎ直しを止め、
      // ログイン画面に戻す（AC-13-2）
      if (!opened) void this.refresh();
    };
  }

  private disconnect(): void {
    const socket = this.socket;
    if (!socket) return;
    this.socket = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
  }

  /** 1、2、4、8 秒…と間をあけ、最大 30 秒の間隔でつなぎ直す（AC-7-5）。 */
  private scheduleRetry(): void {
    if (!this.visible || this.retryTimer !== null) return;
    const wait = Math.min(FIRST_RETRY_MS * 2 ** this.attempts, MAX_RETRY_MS);
    this.attempts += 1;
    this.retryTimer = this.deps.setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, wait);
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) this.deps.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private setConnected(connected: boolean): void {
    if (this.state.connected === connected) return;
    this.state = { ...this.state, connected };
    this.emit();
  }

  private emit(): void {
    this.state = { ...this.state, items: [...this.items.values()] };
    for (const listener of this.listeners) listener();
  }
}

function changedSeq(data: string): number | null {
  try {
    const message = JSON.parse(data) as { type?: unknown; seq?: unknown };
    return message.type === "changed" && typeof message.seq === "number" ? message.seq : null;
  } catch {
    return null;
  }
}
