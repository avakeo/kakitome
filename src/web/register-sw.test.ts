import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./register-sw";

describe("Service Worker の登録（T-74）", () => {
  it("AC-9-2 本番のビルドでは /sw.js を登録する", async () => {
    const register = vi.fn(async () => ({}));
    await registerServiceWorker({ serviceWorker: { register } }, true);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("開発中（pnpm run dev）や、Service Worker のないブラウザでは登録しない", async () => {
    const register = vi.fn(async () => ({}));
    await registerServiceWorker({ serviceWorker: { register } }, false);
    await registerServiceWorker({}, true);
    expect(register).not.toHaveBeenCalled();
  });
});
