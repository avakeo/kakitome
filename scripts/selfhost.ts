// デスクトップアプリに入れる公開の道具（Node、wrangler、Worker のビルド）の置き場所（design.md 15 章）。
// Rust の selfhost_paths（apps/desktop/src-tauri/src/selfhost.rs）と合わせる。
import { posix, win32 } from "node:path";

export type SelfhostLayout = { node: string; wranglerJs: string; workerConfig: string };

export function selfhostLayout(base: string, platform: NodeJS.Platform): SelfhostLayout {
  const path = platform === "win32" ? win32 : posix;
  return {
    node:
      platform === "win32"
        ? path.join(base, "node", "node.exe")
        : path.join(base, "node", "bin", "node"),
    wranglerJs: path.join(base, "wrangler", "node_modules", "wrangler", "bin", "wrangler.js"),
    workerConfig: path.join(base, "worker", "kakitome", "wrangler.json"),
  };
}

/** アプリに入れる wrangler の package.json。開発で使う版と同じにする。 */
export function wranglerPackage(rootPackage: { devDependencies?: Record<string, string> }) {
  const version = rootPackage.devDependencies?.wrangler ?? "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("wrangler の版を固定してください");
  return {
    name: "kakitome-selfhost-wrangler",
    private: true,
    dependencies: { wrangler: version },
  };
}
