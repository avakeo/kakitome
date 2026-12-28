import { defineConfig, devices } from "@playwright/test";
import { E2E_ORIGIN, E2E_STATE_DIR, e2eSetupToken } from "./e2e/env.ts";

export default defineConfig({
  testDir: "e2e",
  // 1 つのボード（1 人）を、登録から順に使うので、並べて動かさない
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: E2E_ORIGIN,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // 前回の保存先を消してから動かす（最初の登録から始めるため）
    command: `node -e "require('node:fs').rmSync('${E2E_STATE_DIR}',{recursive:true,force:true})" && vite`,
    url: E2E_ORIGIN,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { KAKITOME_E2E: "1", SETUP_TOKEN: e2eSetupToken() },
  },
});
