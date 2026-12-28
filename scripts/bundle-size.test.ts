import { describe, expect, it } from "vitest";
import { initialScriptPaths, isWithinBudget } from "./bundle-size";

describe("最初に読み込む JavaScript の大きさ（AC-10-1）", () => {
  it("module のスクリプトと modulepreload を、最初に読み込むものとして拾う", () => {
    const html = `
      <script type="module" crossorigin src="/assets/index-abc.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-def.js">
      <link rel="stylesheet" href="/assets/index.css">
      <script src="/legacy.js"></script>`;
    expect(initialScriptPaths(html)).toEqual(["/assets/index-abc.js", "/assets/vendor-def.js"]);
  });

  it("AC-10-1 gzip で 50KB ちょうどは通り、1 バイト超えると落ちる", () => {
    expect(isWithinBudget(50 * 1024)).toBe(true);
    expect(isWithinBudget(50 * 1024 + 1)).toBe(false);
  });
});
