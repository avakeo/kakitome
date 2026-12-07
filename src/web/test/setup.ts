import { cleanup } from "@testing-library/preact";
import { afterEach, beforeEach, vi } from "vitest";

// 画面のテストでは本物の通信をしない。Api を渡し忘れたら、つながらなかったのと同じに扱う
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("テストでは通信しない");
    }),
  );
});

// globals を使わないので、テストごとの後片付けを自分で登録する
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
