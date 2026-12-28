// ビルドした画面の、最初に読み込む JavaScript の大きさを測る。上限を超えたら終了コード 1。
// 使い方: pnpm run build && pnpm run size
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { BUDGET_BYTES, initialScriptPaths, isWithinBudget } from "./bundle-size.ts";

const clientDir = join(import.meta.dirname, "..", "dist", "client");
const html = readFileSync(join(clientDir, "index.html"), "utf8");

let total = 0;
for (const path of initialScriptPaths(html)) {
  const size = gzipSync(readFileSync(join(clientDir, path))).length;
  total += size;
  console.log(`${path}: ${(size / 1024).toFixed(2)} KB (gzip)`);
}
console.log(`合計: ${(total / 1024).toFixed(2)} KB / 上限 ${BUDGET_BYTES / 1024} KB`);

if (!isWithinBudget(total)) {
  console.error("最初に読み込む JavaScript が上限を超えています（AC-10-1）");
  process.exit(1);
}
