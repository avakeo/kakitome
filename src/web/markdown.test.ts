// @vitest-environment jsdom
// DOMPurify は happy-dom では木をたどれず、何も取り除かない。本物のブラウザに近い jsdom で確かめる
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

function dom(markdown: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = renderMarkdown(markdown);
  return div;
}

describe("Markdown 表示（T-71）", () => {
  it("AC-11-1 表、チェックボックス、打ち消し線、コードブロック、自動リンクを表示する", () => {
    const view = dom(
      [
        "| a | b |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "- [x] 済み",
        "- [ ] まだ",
        "",
        "~~消す~~",
        "",
        "```",
        "const x = 1;",
        "```",
        "",
        "https://example.com",
      ].join("\n"),
    );
    expect(view.querySelector("table td")?.textContent).toBe("1");
    expect(view.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    expect(view.querySelector("del")?.textContent).toBe("消す");
    expect(view.querySelector("pre code")?.textContent).toContain("const x = 1;");
    expect(view.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  });

  it("AC-11-4 リンクは新しいタブで開く", () => {
    const link = dom("[例](https://example.com)").querySelector("a");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("AC-11-4 javascript: で始まるリンクは動かない", () => {
    for (const href of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "vbscript:x",
    ]) {
      const view = dom(`[押す](${href}) <a href="${href}">生</a>`);
      for (const a of view.querySelectorAll("a")) expect(a.getAttribute("href"), href).toBeNull();
    }
  });

  it("AC-11-4 mailto: のリンクは残す", () => {
    expect(dom("[メール](mailto:me@example.com)").querySelector("a")?.getAttribute("href")).toBe(
      "mailto:me@example.com",
    );
  });

  it("AC-2-6 スクリプトやイベントの属性は取り除く", () => {
    const view = dom(
      '<script>alert(1)</script><img src="x" onerror="alert(1)"><b onclick="x">太</b>',
    );
    expect(view.querySelector("script")).toBeNull();
    expect(view.querySelector("[onerror]")).toBeNull();
    expect(view.querySelector("[onclick]")).toBeNull();
    expect(view.querySelector("b")?.textContent).toBe("太");
  });

  it("AC-11-1 1 つの改行も、そのまま改行として出す", () => {
    expect(renderMarkdown("1 行目\n2 行目")).toContain("<br>");
  });
});
