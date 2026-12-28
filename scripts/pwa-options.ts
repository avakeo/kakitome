// PWA の manifest と Service Worker の設定（spec.md AC-9-1、AC-9-2、design.md 9 章）。
// vite.config.ts から読み、テストでも中身を確かめる。

/** ホーム画面に追加したときの情報。 */
export const MANIFEST = {
  name: "kakitome",
  short_name: "kakitome",
  description: "自分の端末どうしで、短いテキストや画像を受け渡すメモボード",
  lang: "ja",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#ffffff",
  theme_color: "#3a6ea5",
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
} as const;

/**
 * Service Worker は画面のファイルだけを先にキャッシュする。API の応答と画像はキャッシュしない
 * （共用の PC に中身を残さないため。design.md 9 章、AC-8-14）。
 * アプリのログインのページ（/app-login）は、古い版の画面が返ってログインを始められなくならないように、
 * キャッシュの画面を返さず毎回サーバーから読む（AC-14-7）。
 */
export const WORKBOX = {
  globPatterns: ["**/*.{html,js,css,png,webmanifest}"],
  navigateFallback: "index.html",
  navigateFallbackDenylist: [/^\/api\//, /^\/app-login\/?(\?|$)/],
  runtimeCaching: [] as never[],
  cleanupOutdatedCaches: true,
};
