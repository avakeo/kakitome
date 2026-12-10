import { exports } from "cloudflare:workers";
import { ORIGIN } from "./test-helpers";

/** WebSocket をつなぐ。つながったら受け取ったメッセージと、切れたときのコードを集める。 */
export async function connect(headers: Record<string, string>, query = "") {
  const res = await exports.default.fetch(`${ORIGIN}/api/ws${query}`, {
    headers: { upgrade: "websocket", origin: ORIGIN, ...headers },
  });
  const ws = res.webSocket;
  const messages: string[] = [];
  let closeCode: number | null = null;
  const waiters: (() => void)[] = [];
  const wake = () => {
    for (const w of waiters.splice(0)) w();
  };
  if (ws) {
    ws.accept();
    ws.addEventListener("message", (e) => {
      messages.push(typeof e.data === "string" ? e.data : "");
      wake();
    });
    ws.addEventListener("close", (e) => {
      closeCode = e.code;
      wake();
    });
  }

  async function until<T>(check: () => T | null, timeoutMs = 2000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = check();
      if (value !== null) return value;
      if (Date.now() > deadline) throw new Error("待っても届かなかった");
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  return {
    res,
    ws,
    messages,
    /** n 個目（0 から）のメッセージを JSON として待つ。 */
    message: (n: number) =>
      until(() => (messages[n] === undefined ? null : (JSON.parse(messages[n]) as unknown))),
    raw: (n: number) => until(() => messages[n] ?? null),
    closed: () => until(() => closeCode),
    get closeCode() {
      return closeCode;
    },
  };
}
