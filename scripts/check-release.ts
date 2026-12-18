// リリースの前に、タグとアプリの版、更新の公開鍵を確かめる（T-98）。
// 使い方: node scripts/check-release.ts <タグ>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { releaseProblems } from "./release.ts";

const tauriDir = join(import.meta.dirname, "..", "apps", "desktop", "src-tauri");
const problems = releaseProblems(
  process.argv[2] ?? "",
  JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8")),
  readFileSync(join(tauriDir, "Cargo.toml"), "utf8"),
);
for (const problem of problems) console.error(problem);
process.exit(problems.length === 0 ? 0 : 1);
