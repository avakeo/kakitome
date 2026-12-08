import { cloudflare } from "@cloudflare/vite-plugin";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { MANIFEST, WORKBOX } from "./scripts/pwa-options.ts";

export default defineConfig({
  plugins: [
    preact(),
    cloudflare(),
    VitePWA({
      // 登録は src/web/register-sw.ts で行う（CSP でインラインのスクリプトを使えないため）
      injectRegister: false,
      registerType: "autoUpdate",
      // アイコンは workbox.globPatterns で拾うので、二重に入れない
      includeManifestIcons: false,
      manifest: { ...MANIFEST, icons: [...MANIFEST.icons] },
      workbox: { ...WORKBOX, navigateFallbackDenylist: [...WORKBOX.navigateFallbackDenylist] },
    }),
  ],
});
