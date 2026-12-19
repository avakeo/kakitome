import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { MIGRATION_COUNT, migrate } from "./schema";

const EXPECTED_TABLES = [
  "app_codes",
  "auth_throttle",
  "challenges",
  "credentials",
  "items",
  "meta",
  "recovery_codes",
  "schema_migrations",
  "send_keys",
  "sessions",
  "settings",
  "used_refresh_tokens",
  "used_setup_tokens",
  "ws_tickets",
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
      expect(versions).toHaveLength(MIGRATION_COUNT);
    });
  });

  it("AC-14-8 版 3 で、セッションに種類とリフレッシュトークンの欄が増える", async () => {
    const stub = env.BOARD.get(env.BOARD.idFromName("schema-v3"));
    await runInDurableObject(stub, (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec(
        `INSERT INTO sessions (id, token_hash, label, created_at, last_used_at, expires_at)
         VALUES ('v2', 'hash', 'Mac', 1, 1, 10)`,
      );
      const row = sql
        .exec<{
          kind: string;
          refresh_token_hash: string | null;
          access_expires_at: number | null;
        }>("SELECT kind, refresh_token_hash, access_expires_at FROM sessions WHERE id = 'v2'")
        .one();
      expect(row).toEqual({
        kind: "browser",
        refresh_token_hash: null,
        access_expires_at: null,
      });
    });
  });

  it("AC-16-12 版 4 のデータに版 5 を当てると、送信用の鍵の表ができ、セッションと項目は残る", async () => {
    const stub = env.BOARD.get(env.BOARD.idFromName("schema-v5"));
    await runInDurableObject(stub, (_instance, state) => {
      const sql = state.storage.sql;
      // 版 4 の形に戻し、セッションと項目を 1 つずつ置く
      sql.exec("DROP TABLE send_keys");
      sql.exec("DELETE FROM schema_migrations WHERE version >= 5");
      sql.exec(
        `INSERT INTO sessions (id, token_hash, label, created_at, last_used_at, expires_at)
         VALUES ('old', 'hash', 'Mac', 1, 1, 10)`,
      );
      sql.exec(
        `INSERT INTO items (id, slot, kind, body, lifetime, expires_at, created_at, updated_at, seq)
         VALUES ('old', 0, 'text', '版 4 のメモ', '24h', 10, 1, 1, 1)`,
      );

      migrate(state.storage);

      expect(tableNames(sql)).toEqual(EXPECTED_TABLES);
      expect(sql.exec("SELECT id FROM sessions").toArray()).toEqual([{ id: "old" }]);
      expect(sql.exec("SELECT body FROM items").toArray()).toEqual([{ body: "版 4 のメモ" }]);
    });
  });

  it("AC-6-1 版 2 で寿命の値を増やしても、版 1 で置いた項目は残る", async () => {
    const stub = env.BOARD.get(env.BOARD.idFromName("schema-v2"));
    await runInDurableObject(stub, (_instance, state) => {
      const sql = state.storage.sql;
      // 版 1 の items の表に戻し、項目を 1 つ置く
      sql.exec("DROP TABLE items");
      sql.exec(`
        CREATE TABLE items (
          id TEXT PRIMARY KEY,
          slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 6),
          kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
          body TEXT,
          image_mime TEXT,
          image_bytes INTEGER,
          encryption TEXT NOT NULL DEFAULT 'none',
          lifetime TEXT NOT NULL CHECK (lifetime IN ('10m', '1h', '24h', 'once')),
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          seq INTEGER NOT NULL
        );
        CREATE INDEX items_seq ON items (seq);
        CREATE INDEX items_expires_at ON items (expires_at);
      `);
      // 版 3 から後で足した欄と表を落として、版 1 の形に戻す
      sql.exec("DROP TABLE send_keys");
      sql.exec("DROP TABLE app_codes");
      sql.exec("DROP TABLE used_refresh_tokens");
      sql.exec("DROP TABLE ws_tickets");
      sql.exec("DROP INDEX sessions_refresh_token_hash");
      sql.exec("DROP TABLE sessions");
      sql.exec(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_used_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          reauth_at INTEGER,
          revoked_at INTEGER
        );
      `);
      sql.exec("DELETE FROM schema_migrations WHERE version >= 2");
      sql.exec(
        `INSERT INTO items (id, slot, kind, body, lifetime, expires_at, created_at, updated_at, seq)
         VALUES ('old', 0, 'text', '版 1 のメモ', '24h', 10, 1, 1, 1)`,
      );

      migrate(state.storage);

      const row = sql.exec<{ body: string }>("SELECT body FROM items WHERE id = 'old'").one();
      expect(row.body).toBe("版 1 のメモ");
      sql.exec(
        `INSERT INTO items (id, slot, kind, body, lifetime, expires_at, created_at, updated_at, seq)
         VALUES ('new', 0, 'text', '無期限', 'forever', 10, 1, 1, 2)`,
      );
      const indexes = sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'items' AND name LIKE 'items_%' ORDER BY name",
        )
        .toArray()
        .map((r) => r.name);
      expect(indexes).toEqual(["items_expires_at", "items_seq"]);
    });
  });
});
