type Navigatorish = {
  serviceWorker?: { register(url: string, options: { scope: string }): Promise<unknown> };
};

/**
 * Service Worker を登録する（AC-9-2）。開発中（pnpm run dev）は、古い画面が残って紛らわしいので登録しない。
 * 登録に失敗しても、画面はネットワークから読めば動くので、何もしない。
 */
export async function registerServiceWorker(nav: Navigatorish, production: boolean): Promise<void> {
  if (!production || nav.serviceWorker === undefined) return;
  try {
    await nav.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    // オフラインで動かせないだけで、ほかは動く
  }
}
