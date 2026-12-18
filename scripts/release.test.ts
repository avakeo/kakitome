import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseProblems, UPDATE_ENDPOINT } from "./release.ts";

const root = join(import.meta.dirname, "..");
const tauriDir = join(root, "apps", "desktop", "src-tauri");

const conf = (pubkey?: string) => ({
  version: "0.2.0",
  bundle: { createUpdaterArtifacts: true },
  plugins: { updater: { endpoints: [UPDATE_ENDPOINT], ...(pubkey ? { pubkey } : {}) } },
});
const cargo = '[package]\nname = "kakitome-desktop"\nversion = "0.2.0"\n';

describe("デスクトップアプリのリリース（T-98）", () => {
  it("T-98 タグとアプリの版が合い、更新の公開鍵があれば、リリースできる", () => {
    expect(releaseProblems("v0.2.0", conf("PUBKEY"), cargo)).toEqual([]);
  });

  it("T-98 タグの版が tauri.conf.json か Cargo.toml と違えば止める", () => {
    expect(releaseProblems("v0.3.0", conf("PUBKEY"), cargo)).toEqual([
      "タグ v0.3.0 と tauri.conf.json の版 0.2.0 が違います",
      "タグ v0.3.0 と Cargo.toml の版 0.2.0 が違います",
    ]);
    expect(releaseProblems("0.2.0", conf("PUBKEY"), cargo)).toContain(
      "タグは v と版（例: v0.2.0）にしてください",
    );
  });

  it("AC-14-14 更新の公開鍵がなければ止める。署名を確かめられない更新は配らない", () => {
    expect(releaseProblems("v0.2.0", conf(), cargo)).toEqual([
      "tauri.conf.json の plugins.updater.pubkey に、更新の署名の公開鍵を入れてください",
    ]);
  });

  it("AC-14-14 更新は GitHub Releases の最新の latest.json から取り、更新のファイルを作る", () => {
    const real = JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8"));
    expect(real.bundle.createUpdaterArtifacts).toBe(true);
    expect(real.plugins.updater.endpoints).toEqual([UPDATE_ENDPOINT]);
    expect(UPDATE_ENDPOINT).toBe(
      "https://github.com/avakeo/kakitome/releases/latest/download/latest.json",
    );
  });

  it("T-98 リリースのワークフローは、タグで動き、3 つの OS と CPU でビルドし、Action を SHA で固定する", () => {
    const yml = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(yml).toMatch(/tags:\s*\n\s*- "v\*"/);
    for (const runner of ["macos-latest", "macos-15-intel", "windows-latest"]) {
      expect(yml).toContain(runner);
    }
    for (const line of yml.split("\n").filter((l) => l.includes("uses:"))) {
      expect(line).toMatch(/@[0-9a-f]{40}\b/);
    }
    expect(yml).toContain("node scripts/check-release.ts");
    expect(yml).toContain("pnpm run prepare:selfhost");
    expect(yml).toContain("secrets.TAURI_SIGNING_PRIVATE_KEY");
  });

  it("T-98 下書きのリリースの ID は、作った API の応答から取り、取れなければ止める", () => {
    const yml = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    // 作った直後の一覧には、新しい下書きがまだ載っていないことがある（v0.1.0 で ID が空になり、何も置かれなかった）
    expect(yml).not.toMatch(/gh api "repos\/\$GITHUB_REPOSITORY\/releases" --jq "\.\[\]/);
    expect(yml).toMatch(
      /gh api --method POST "repos\/\$GITHUB_REPOSITORY\/releases"[^\n]*\\\n[\s\S]*?--jq \.id/,
    );
    expect(yml).toContain('test -n "$id"');
  });
});
