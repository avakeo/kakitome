// 公開の前に wrangler.jsonc の設定を確かめる。おかしければ終了コード 1。
// 使い方: pnpm run deploy（本番）と pnpm run build:selfhost（配る形）の最初に動く
//   node scripts/check-deploy-config.ts            env.production を確かめる
//   node scripts/check-deploy-config.ts selfhost   env.selfhost を確かめる
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseJsonc,
  productionProblems,
  rateLimitProblems,
  selfhostProblems,
} from "./deploy-config.ts";

const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
const config = parseJsonc(text);
const problems = [
  ...(process.argv[2] === "selfhost"
    ? selfhostProblems(config as Parameters<typeof selfhostProblems>[0])
    : productionProblems(config as Parameters<typeof productionProblems>[0])),
  ...rateLimitProblems(config as Parameters<typeof rateLimitProblems>[0]),
  ...rateLimitProblems(config as Parameters<typeof rateLimitProblems>[0], "SEND_LIMITER"),
];
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
