import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const EXPECTED_TABLES = [
  "auth_throttle",
  "challenges",
  "credentials",
  "items",
  "meta",
  "recovery_codes",
  "schema_migrations",
  "sessions",
  "settings",
  "used_setup_tokens",
];

function tableNames(sql: SqlStorage): string[] {
  return sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .toArray()
    .map((row) => row.name);
}

describe("Board のスキーマ", () => {
  it("初めて呼んだとき、すべての表ができている", async () => {
    const stub = env.BOARD.get(env.BOARD.idFromName("schema-first"));
    await runInDurableObject(stub, (_instance, state) => {
      expect(tableNames(state.storage.sql)).toEqual(EXPECTED_TABLES);
    });
  });

  it("2 回目に呼んでも表を作り直さない", async () => {
    const stub = env.BOARD.get(env.BOARD.idFromName("schema-second"));
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec("INSERT INTO meta (key, value) VALUES ('probe', 'kept')");
    });

    await evictDurableObject(stub);

    await runInDurableObject(stub, (_instance, state) => {
      const sql = state.storage.sql;
      const probe = sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'probe'").one();
      expect(probe.value).toBe("kept");
      const versions = sql.exec("SELECT version FROM schema_migrations").toArray();
      expect(versions).toHaveLength(1);
    });
  });
});
