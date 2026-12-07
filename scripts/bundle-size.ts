/** 最初に読み込む JavaScript の上限（gzip 後のバイト数）。spec.md AC-10-1。 */
export const BUDGET_BYTES = 50 * 1024;

/** index.html から、最初に読み込む JavaScript（module のスクリプトと modulepreload）のパスを拾う。 */
export function initialScriptPaths(html: string): string[] {
  const paths: string[] = [];
  for (const tag of html.match(/<(script|link)\b[^>]*>/g) ?? []) {
    const isModuleScript = /^<script\b/.test(tag) && /\btype="module"/.test(tag);
    const isModulePreload = /^<link\b/.test(tag) && /\brel="modulepreload"/.test(tag);
    if (!isModuleScript && !isModulePreload) continue;
    const path = tag.match(/\b(?:src|href)="([^"]+)"/)?.[1];
    if (path) paths.push(path);
  }
  return paths;
}

export function isWithinBudget(gzipBytes: number): boolean {
  return gzipBytes <= BUDGET_BYTES;
}
