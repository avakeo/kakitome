// 公開の前に wrangler.jsonc の本番の設定を確かめる。おかしければ終了コード 1。
// 使い方: pnpm run deploy の最初に動く
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonc, productionProblems } from "./deploy-config.ts";

const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
const problems = productionProblems(parseJsonc(text) as Parameters<typeof productionProblems>[0]);
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
