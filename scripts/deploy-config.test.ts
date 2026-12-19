import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseJsonc,
  productionProblems,
  rateLimitProblems,
  selfhostProblems,
} from "./deploy-config.ts";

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

describe("配る形の設定の確かめ（T-101）", () => {
  const base = {
    vars: undefined as Record<string, string> | undefined,
    secrets: { required: ["SETUP_TOKEN"] },
    durable_objects: { bindings: [{ name: "BOARD", class_name: "Board" }] },
    r2_buckets: [{ binding: "IMAGES", bucket_name: "kakitome-images" }],
  };

  it("AC-15-4 wrangler.jsonc の env.selfhost は、アドレスを書かずにアプリから渡す形になっている", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
    expect(selfhostProblems(parseJsonc(text) as Parameters<typeof selfhostProblems>[0])).toEqual(
      [],
    );
  });

  it("AC-15-4 env.selfhost に RP_ID や ORIGINS が書いてあれば止める", () => {
    expect(
      selfhostProblems({ env: { selfhost: { ...base, vars: { RP_ID: "a.workers.dev" } } } }),
    ).toContain("env.selfhost には RP_ID と ORIGINS を書かない（アプリが --var で渡す）");
  });

  it("env.selfhost がない、または Durable Object、R2、設定トークンが足りなければ止める", () => {
    expect(selfhostProblems({})).toEqual(["wrangler.jsonc に env.selfhost がありません"]);
    expect(selfhostProblems({ env: { selfhost: {} } })).toEqual([
      "env.selfhost に Durable Object の BOARD がありません",
      "env.selfhost に R2 の IMAGES がありません",
      "env.selfhost の secrets.required に SETUP_TOKEN がありません",
    ]);
  });
});

describe("ログインの API の Rate Limiting の設定（design.md 7 章）", () => {
  const limiter = { name: "AUTH_LIMITER", namespace_id: "1001", simple: { limit: 10, period: 60 } };

  it("AC-8-12 wrangler.jsonc は、上と production と selfhost のどれにも AUTH_LIMITER がある", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
    expect(rateLimitProblems(parseJsonc(text) as Parameters<typeof rateLimitProblems>[0])).toEqual(
      [],
    );
  });

  it("AC-8-12 env に AUTH_LIMITER がなければ止める。ratelimits は env に引き継がれない", () => {
    expect(
      rateLimitProblems({
        ratelimits: [limiter],
        env: { production: { ratelimits: [limiter] }, selfhost: {} },
      }),
    ).toEqual(["env.selfhost の ratelimits に AUTH_LIMITER がありません"]);
    expect(rateLimitProblems({ env: { production: {}, selfhost: {} } })).toEqual([
      "wrangler.jsonc の ratelimits に AUTH_LIMITER がありません",
      "env.production の ratelimits に AUTH_LIMITER がありません",
      "env.selfhost の ratelimits に AUTH_LIMITER がありません",
    ]);
  });

  it("AC-16-9 wrangler.jsonc は、上と production と selfhost のどれにも SEND_LIMITER があり、1 分 30 回までにする", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
    const config = parseJsonc(text) as Parameters<typeof rateLimitProblems>[0];
    expect(rateLimitProblems(config, "SEND_LIMITER")).toEqual([]);
    const send = {
      name: "SEND_LIMITER",
      namespace_id: "1002",
      simple: { limit: 30, period: 60 },
    };
    for (const place of [config, config.env?.production, config.env?.selfhost]) {
      expect(place?.ratelimits).toContainEqual(send);
    }
  });

  it("AC-16-9 SEND_LIMITER がなければ止める", () => {
    const places = { ratelimits: [limiter] };
    expect(
      rateLimitProblems(
        { ...places, env: { production: places, selfhost: places } },
        "SEND_LIMITER",
      ),
    ).toEqual([
      "wrangler.jsonc の ratelimits に SEND_LIMITER がありません",
      "env.production の ratelimits に SEND_LIMITER がありません",
      "env.selfhost の ratelimits に SEND_LIMITER がありません",
    ]);
  });
});
