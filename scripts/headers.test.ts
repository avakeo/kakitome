import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "../src/domain/security-headers.ts";

/** public/_headers の「/*」に書いたヘッダーを読む。 */
function readAssetHeaders(): Record<string, string> {
  const lines = readFileSync(new URL("../public/_headers", import.meta.url), "utf8").split("\n");
  const start = lines.indexOf("/*");
  const headers: Record<string, string> = {};
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+\S/.test(line)) break;
    const [name, ...rest] = line.trim().split(":");
    headers[(name ?? "").toLowerCase()] = rest.join(":").trim();
  }
  return headers;
}

describe("画面のファイルのヘッダー（T-37）", () => {
  it("応答に CSP と HSTS が付く（画面のファイルにも API と同じヘッダーを付ける）", () => {
    expect(readAssetHeaders()).toEqual(SECURITY_HEADERS);
  });
});
