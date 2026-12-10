import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const tauriDir = join(root, "apps", "desktop", "src-tauri");

type TauriConfig = {
  build: { frontendDist: string };
  app: {
    windows: { label: string }[];
    security: { csp: string };
  };
};

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(join(tauriDir, path), "utf8")) as T;
}

function readText(path: string): string {
  return readFileSync(join(tauriDir, path), "utf8");
}

// T-90 は土台なので、対応する受け入れ条件はまだない。T-90 が満たすべき形をここで固定する。
describe("デスクトップアプリの土台（T-90）", () => {
  it("T-90 窓には、デスクトップ用にビルドした画面（dist-desktop）だけを入れる", () => {
    const config = readJson<TauriConfig>("tauri.conf.json");
    expect(config.build.frontendDist).toBe("../../../dist-desktop");
    expect(config.app.windows.map((window) => window.label)).toContain("main");
  });

  it("T-90 CSP は design.md 14 章のとおりで、接続先を API と IPC に限る", () => {
    const { csp } = readJson<TauriConfig>("tauri.conf.json").app.security;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("img-src 'self' blob: data:");
    expect(csp).toContain(
      "connect-src https://kakitome.avakeo.workers.dev wss://kakitome.avakeo.workers.dev ipc: http://ipc.localhost",
    );
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
  });

  it("T-90 mac は Dock に出さず、メニューバーだけで動かす", () => {
    expect(readText("src/lib.rs")).toContain("ActivationPolicy::Accessory");
  });

  it("T-90 capabilities には、窓で使う core の命令だけを許す", () => {
    const capability = readJson<{ windows: string[]; permissions: string[] }>(
      "capabilities/default.json",
    );
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toContain("core:default");
  });

  it("T-90 デスクトップ用のビルドは、Service Worker を作らず、画面を相対の URL で読み込む", () => {
    const outDir = join(root, "dist-desktop");
    rmSync(outDir, { recursive: true, force: true });
    execFileSync(
      process.execPath,
      ["node_modules/vite/bin/vite.js", "build", "--mode", "desktop"],
      {
        cwd: root,
        stdio: "pipe",
      },
    );

    expect(existsSync(join(outDir, "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "sw.js"))).toBe(false);
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toMatch(/(?:src|href)="\.\//);
    expect(html).not.toContain("manifest.webmanifest");
  });
});
