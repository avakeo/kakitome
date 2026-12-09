import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc, productionProblems } from "./deploy-config.ts";

const config = (rpId: string, origins: string) => ({
  env: { production: { vars: { RP_ID: rpId, ORIGINS: origins } } },
});

describe("公開の前の設定の確かめ（T-81）", () => {
  it("RP_ID が workers.dev のアドレスで、ORIGINS がその https なら通す", () => {
    expect(
      productionProblems(config("kakitome.me.workers.dev", "https://kakitome.me.workers.dev")),
    ).toEqual([]);
  });

  it("サブドメインを書き換えていなければ止める", () => {
    expect(
      productionProblems(
        config("kakitome.SUBDOMAIN.workers.dev", "https://kakitome.SUBDOMAIN.workers.dev"),
      ),
    ).toContain(
      "RP_ID の SUBDOMAIN を、アカウントの workers.dev のサブドメインに書き換えてください",
    );
  });

  it("localhost のまま、または ORIGINS が RP_ID と合わなければ止める", () => {
    expect(productionProblems(config("localhost", "http://localhost:5173"))).toContain(
      "RP_ID が localhost のままです",
    );
    expect(
      productionProblems(config("kakitome.me.workers.dev", "https://other.example")),
    ).toContain("ORIGINS は https://kakitome.me.workers.dev にしてください");
  });

  it("本番の設定がなければ止める", () => {
    expect(productionProblems({})).toEqual([
      "wrangler.jsonc に env.production の vars がありません",
    ]);
  });

  it("wrangler.jsonc をコメントごと読める", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
    const parsed = parseJsonc(text) as { name?: string };
    expect(parsed.name).toBe("kakitome");
    expect(
      parseJsonc('{\n  // コメント\n  "url": "https://a.example" // 後ろのコメント\n}'),
    ).toEqual({
      url: "https://a.example",
    });
  });
});
