// 公開の前に、wrangler.jsonc の本番の設定（env.production）を確かめる（docs/deploy.md）。

/** JSON with Comments を読む。文字列の中の // は残し、行のコメントと末尾のカンマを取り除く。 */
export function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else {
      out += ch;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

type Config = { env?: { production?: { vars?: { RP_ID?: string; ORIGINS?: string } } } };

/** 本番の設定のおかしいところを返す。空なら公開してよい。 */
export function productionProblems(config: Config): string[] {
  const vars = config.env?.production?.vars;
  if (!vars?.RP_ID || !vars.ORIGINS)
    return ["wrangler.jsonc に env.production の vars がありません"];
  const problems: string[] = [];
  if (vars.RP_ID.includes("SUBDOMAIN")) {
    problems.push(
      "RP_ID の SUBDOMAIN を、アカウントの workers.dev のサブドメインに書き換えてください",
    );
  }
  if (vars.RP_ID === "localhost") problems.push("RP_ID が localhost のままです");
  if (vars.ORIGINS !== `https://${vars.RP_ID}`) {
    problems.push(`ORIGINS は https://${vars.RP_ID} にしてください`);
  }
  return problems;
}

type Env = {
  vars?: Record<string, string>;
  secrets?: { required?: string[] };
  durable_objects?: { bindings?: { name: string }[] };
  r2_buckets?: { binding: string }[];
};

/** 配る形の設定（env.selfhost）のおかしいところを返す。アプリが公開に使う（design.md 15 章）。 */
export function selfhostProblems(config: { env?: { selfhost?: Env } }): string[] {
  const env = config.env?.selfhost;
  if (!env) return ["wrangler.jsonc に env.selfhost がありません"];
  const problems: string[] = [];
  if (env.vars?.RP_ID !== undefined || env.vars?.ORIGINS !== undefined) {
    problems.push("env.selfhost には RP_ID と ORIGINS を書かない（アプリが --var で渡す）");
  }
  if (!env.durable_objects?.bindings?.some((b) => b.name === "BOARD")) {
    problems.push("env.selfhost に Durable Object の BOARD がありません");
  }
  if (!env.r2_buckets?.some((b) => b.binding === "IMAGES")) {
    problems.push("env.selfhost に R2 の IMAGES がありません");
  }
  if (!env.secrets?.required?.includes("SETUP_TOKEN")) {
    problems.push("env.selfhost の secrets.required に SETUP_TOKEN がありません");
  }
  return problems;
}

type RateLimits = { ratelimits?: { name: string }[] };

/** Rate Limiting の設定が、上と production と selfhost のどれにもあるか（design.md 7 章、16 章）。 */
export function rateLimitProblems(
  config: RateLimits & { env?: { production?: RateLimits; selfhost?: RateLimits } },
  limiter: "AUTH_LIMITER" | "SEND_LIMITER" = "AUTH_LIMITER",
): string[] {
  const has = (place?: RateLimits) =>
    place?.ratelimits?.some((limit) => limit.name === limiter) ?? false;
  const problems: string[] = [];
  if (!has(config)) problems.push(`wrangler.jsonc の ratelimits に ${limiter} がありません`);
  for (const name of ["production", "selfhost"] as const) {
    if (!has(config.env?.[name])) {
      problems.push(`env.${name} の ratelimits に ${limiter} がありません`);
    }
  }
  return problems;
}
