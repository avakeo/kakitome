import { describe, expect, it, vi } from "vitest";
import { takeSetupToken } from "./setup-link";

const TOKEN = "AbCd_-0123456789abcdefghijklmnopqrstuvwxyzAB";

function where(href: string) {
  const url = new URL(href);
  const replaceState = vi.fn();
  return {
    location: { hash: url.hash, pathname: url.pathname, search: url.search },
    history: { replaceState, state: null },
  };
}

describe("最初の登録のアドレスの設定トークン（T-102）", () => {
  it("AC-15-6 #setup-token= の値を返し、アドレスからすぐに消す", () => {
    const { location, history } = where(`https://k.me.workers.dev/?a=1#setup-token=${TOKEN}`);
    expect(takeSetupToken(location, history)).toBe(TOKEN);
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/?a=1");
  });

  it("#setup-token= がなければ null を返し、アドレスを変えない", () => {
    const { location, history } = where("https://k.me.workers.dev/#other");
    expect(takeSetupToken(location, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("値が空なら null を返すが、アドレスからは消す", () => {
    const { location, history } = where("https://k.me.workers.dev/#setup-token=");
    expect(takeSetupToken(location, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalled();
  });
});
