import { existsSync, readFileSync } from "node:fs";

/** E2E の画面と Worker を動かすポート。ふだんの `pnpm run dev`（5173）とぶつからないようにする。 */
export const E2E_PORT = 5174;
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;

/** E2E の Durable Object と R2 の保存先。走らせるたびに消して、最初の登録から始める。 */
export const E2E_STATE_DIR = ".wrangler/e2e-state";

/** .dev.vars がないときに使う、E2E だけの設定トークン。空の保存先でしか使わない。 */
const FALLBACK_TOKEN = "e2e-setup-token-only-for-local-tests-0123456789";

/**
 * E2E で使う設定トークン。
 * .dev.vars があると、wrangler は環境変数より .dev.vars の値を使うため、そちらに合わせる。
 * .dev.vars がなければ（CI など）、FALLBACK_TOKEN を環境変数で Worker に渡す。
 */
export function e2eSetupToken(): string {
  if (existsSync(".dev.vars")) {
    const line = readFileSync(".dev.vars", "utf8")
      .split("\n")
      .find((l) => l.startsWith("SETUP_TOKEN="));
    const value = line
      ?.slice("SETUP_TOKEN=".length)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (value) return value;
  }
  return FALLBACK_TOKEN;
}
