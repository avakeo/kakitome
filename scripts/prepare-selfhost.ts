// デスクトップアプリに入れる公開の道具を apps/desktop/src-tauri/selfhost/ に用意する（T-107）。
// 使い方: pnpm run prepare:selfhost（desktop:dev と、リリースのビルドの前に動く）
//   KAKITOME_NODE を指定すると、その Node を入れる。なければ、いま動いている Node を入れる
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { selfhostLayout, wranglerPackage } from "./selfhost.ts";

const root = join(import.meta.dirname, "..");
const out = join(root, "apps", "desktop", "src-tauri", "selfhost");
const layout = selfhostLayout(out, process.platform);
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. Worker のビルド（env.selfhost）
execFileSync(pnpm, ["run", "build:selfhost"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
cpSync(join(root, "dist"), join(out, "worker"), { recursive: true });

// 2. Node
mkdirSync(dirname(layout.node), { recursive: true });
cpSync(process.env.KAKITOME_NODE ?? process.execPath, layout.node);

// 3. wrangler。公開から 2 週間たった版だけを入れ、入れるときのスクリプトは動かさない。
//    wrangler は起動のときに workerd（ローカルで動かす道具）を読むので、公開にしか使わなくても外せない
const wranglerDir = join(out, "wrangler");
mkdirSync(wranglerDir, { recursive: true });
const rootPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(
  join(wranglerDir, "package.json"),
  JSON.stringify(wranglerPackage(rootPackage), null, 2),
);
execFileSync(
  pnpm,
  [
    "install",
    "--ignore-workspace",
    "--prod",
    "--ignore-scripts",
    "--config.node-linker=hoisted",
    "--config.minimum-release-age=20160",
    "--config.save-exact=true",
  ],
  { cwd: wranglerDir, stdio: "inherit", shell: process.platform === "win32" },
);

// 4. 動くかを確かめる
const version = execFileSync(layout.node, [layout.wranglerJs, "--version"], {
  encoding: "utf8",
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
}).trim();
console.log(`selfhost: wrangler ${version}`);
