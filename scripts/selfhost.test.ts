import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { selfhostLayout, wranglerPackage } from "./selfhost.ts";

const root = join(import.meta.dirname, "..");

describe("アプリに入れる公開の道具（T-107）", () => {
  it("T-107 置き場所は、Rust の selfhost_paths と同じ", () => {
    expect(selfhostLayout("/r/selfhost", "darwin")).toEqual({
      node: "/r/selfhost/node/bin/node",
      wranglerJs: "/r/selfhost/wrangler/node_modules/wrangler/bin/wrangler.js",
      workerConfig: "/r/selfhost/worker/kakitome/wrangler.json",
    });
    expect(selfhostLayout("C:\\r\\selfhost", "win32").node).toBe("C:\\r\\selfhost\\node\\node.exe");
    // Rust の側（selfhost.rs）も同じ並びで組み立てている
    const lib = readFileSync(join(root, "apps/desktop/src-tauri/src/selfhost.rs"), "utf8");
    for (const part of ['"selfhost"', '"node.exe"', '"bin"', '"wrangler.js"', '"wrangler.json"']) {
      expect(lib).toContain(part);
    }
  });

  it("T-107 wrangler は package.json と同じ版に固定して入れる", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    };
    expect(wranglerPackage(pkg)).toEqual({
      name: "kakitome-selfhost-wrangler",
      private: true,
      dependencies: { wrangler: pkg.devDependencies.wrangler },
    });
    expect(() => wranglerPackage({ devDependencies: { wrangler: "^4.0.0" } })).toThrow(
      "wrangler の版を固定してください",
    );
  });

  it("T-107 tauri.conf.json は selfhost をアプリの resources に入れる", () => {
    const conf = JSON.parse(
      readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
    ) as { bundle: { resources?: Record<string, string> } };
    expect(conf.bundle.resources).toEqual({ "selfhost/": "selfhost/" });
  });
});
