import { cloudflareTest } from "@cloudflare/vitest-plugin";
import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [preact()],
        test: {
          name: "web",
          environment: "happy-dom",
          include: ["src/web/**/*.test.{ts,tsx}", "src/domain/**/*.test.ts"],
          setupFiles: ["src/web/test/setup.ts"],
          // styles.css?raw で、CSS の中身をテストから読めるようにする
          css: { include: [/styles\.css/] },
        },
      },
      {
        test: {
          name: "node",
          environment: "node",
          include: ["scripts/**/*.test.ts"],
        },
      },
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
        test: {
          name: "worker",
          include: ["src/server/**/*.test.ts", "src/board/**/*.test.ts"],
          exclude: ["src/board/test-helpers.ts"],
        },
      },
    ],
  },
});
