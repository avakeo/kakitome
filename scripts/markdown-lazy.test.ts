import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const webDir = new URL("../src/web/", import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("Markdown の部品の読み込み（T-71）", () => {
  it("AC-10-4 marked と DOMPurify は markdown.ts だけが読み、markdown.ts は import() でだけ読む", () => {
    const offenders: string[] = [];
    for (const path of sourceFiles(webDir)) {
      const name = relative(webDir, path);
      const code = readFileSync(path, "utf8");
      for (const match of code.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)) {
        const spec = match[1] ?? "";
        const typeOnly = /^\s*import\s+type\b/.test(match[0]);
        const library = spec === "marked" || spec === "dompurify";
        const markdownModule = /(^|\/)markdown$/.test(spec);
        if ((library && name !== "markdown.ts") || (markdownModule && !typeOnly)) {
          offenders.push(`${name}: ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("QR コードの部品の読み込み（T-106）", () => {
  it("AC-15-11、AC-10-1 uqr は qr.ts だけが読み、qr.ts は import() でだけ読む", () => {
    const offenders: string[] = [];
    for (const path of sourceFiles(webDir)) {
      const name = relative(webDir, path);
      const code = readFileSync(path, "utf8");
      for (const match of code.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)) {
        const spec = match[1] ?? "";
        const typeOnly = /^\s*import\s+type\b/.test(match[0]);
        if ((spec === "uqr" && name !== "qr.ts") || (/(^|\/)qr$/.test(spec) && !typeOnly)) {
          offenders.push(`${name}: ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
