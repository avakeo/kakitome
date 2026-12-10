import { describe, expect, it } from "vitest";
import { MANIFEST, WORKBOX } from "./pwa-options.ts";

const denied = (path: string) => WORKBOX.navigateFallbackDenylist.some((re) => re.test(path));

describe("PWA（T-74）", () => {
  it("AC-9-2 画面のファイル（HTML、JavaScript、CSS、アイコン）を先にキャッシュし、2 回目からはネットワークを待たない", () => {
    expect(WORKBOX.globPatterns).toEqual(["**/*.{html,js,css,png,webmanifest}"]);
    expect(WORKBOX.navigateFallback).toBe("index.html");
  });

  it("API と画像はキャッシュしない（design.md 9 章）", () => {
    expect(WORKBOX.runtimeCaching).toEqual([]);
    expect(denied("/api/items")).toBe(true);
    expect(denied("/api/images/01JIMAGE0000000000000000AB?v=original")).toBe(true);
    expect(denied("/")).toBe(false);
  });

  it("AC-14-7 アプリのログインのページ（/app-login）は、古い Service Worker のキャッシュではなく毎回サーバーから読む", () => {
    expect(denied("/app-login")).toBe(true);
    expect(denied("/app-login?state=x")).toBe(true);
    expect(denied("/app-login/")).toBe(true);
    expect(denied("/app-loginx")).toBe(false);
  });

  it("AC-9-1 ブラウザのバーなしで開けるように、standalone で、アイコンを 192px と 512px で持つ", () => {
    expect(MANIFEST.display).toBe("standalone");
    expect(MANIFEST.start_url).toBe("/");
    const sizes = MANIFEST.icons.map((icon) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(MANIFEST.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });
});
