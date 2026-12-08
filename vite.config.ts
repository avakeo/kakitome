import { cloudflare } from "@cloudflare/vite-plugin";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { E2E_ORIGIN, E2E_PORT, E2E_STATE_DIR } from "./e2e/env.ts";
import { MANIFEST, WORKBOX } from "./scripts/pwa-options.ts";

/** E2E のときは、ふだんの開発と別のポートと保存先で動かす（e2e/env.ts）。 */
const e2e = process.env.KAKITOME_E2E === "1";

export default defineConfig({
  ...(e2e ? { server: { port: E2E_PORT, strictPort: true } } : {}),
  plugins: [
    preact(),
    cloudflare(
      e2e
        ? {
            persistState: { path: E2E_STATE_DIR },
            config: { vars: { RP_ID: "localhost", ORIGINS: E2E_ORIGIN } },
          }
        : {},
    ),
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
