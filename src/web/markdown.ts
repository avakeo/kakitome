import DOMPurify from "dompurify";
import { marked } from "marked";

/**
 * Markdown を HTML にする（AC-11-1、AC-11-4、design.md 9 章）。
 * この部品は大きいので、最初の読み込みに含めず、Markdown 表示を使うときに import() で読む（AC-10-4）。
 */

/** リンクに許す種類。javascript: などは動かないようにする。 */
const SAFE_LINK = /^(https?:|mailto:)/i;

const purify = DOMPurify();
purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName !== "A") return;
  const href = node.getAttribute("href") ?? "";
  if (!SAFE_LINK.test(href.trim())) node.removeAttribute("href");
  node.setAttribute("target", "_blank");
  node.setAttribute("rel", "noopener noreferrer");
});

export function renderMarkdown(text: string): string {
  // breaks: GitHub のコメントと同じく、1 つの改行もそのまま改行として出す（メモは 1 行ずつ書くことが多いため）
  const html = marked.parse(text, { gfm: true, breaks: true, async: false });
  return purify.sanitize(html, { ADD_ATTR: ["target"] });
}
