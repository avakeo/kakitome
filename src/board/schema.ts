/**
 * Board の SQLite のスキーマ。表の意味は docs/design.md の 2 章を参照。
 * 版を足すときは、MIGRATIONS の末尾に足す。過去の版は書き換えない。
 */
const MIGRATIONS: readonly string[] = [
  // 1: 最初の表
  `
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

  CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    text_limit_bytes INTEGER NOT NULL,
    image_limit_bytes INTEGER NOT NULL,
    default_lifetime TEXT NOT NULL
  );

  CREATE TABLE credentials (
    id TEXT PRIMARY KEY,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    transports TEXT,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );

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

  CREATE TABLE recovery_codes (
    code_hash TEXT PRIMARY KEY,
    used_at INTEGER
  );

  CREATE TABLE challenges (
    id TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE auth_throttle (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    failures INTEGER NOT NULL,
    first_failed_at INTEGER,
    locked_until INTEGER
  );

  CREATE TABLE used_setup_tokens (
    token_hash TEXT PRIMARY KEY
  );

  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: 寿命に 3d、7d、30d、forever を足す（T-79）。SQLite は CHECK を変えられないので、表を作り直す
  `
  CREATE TABLE items_v2 (
    id TEXT PRIMARY KEY,
    slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 6),
    kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
    body TEXT,
    image_mime TEXT,
    image_bytes INTEGER,
    encryption TEXT NOT NULL DEFAULT 'none',
    lifetime TEXT NOT NULL
      CHECK (lifetime IN ('10m', '1h', '24h', '3d', '7d', '30d', 'forever', 'once')),
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    seq INTEGER NOT NULL
  );
  INSERT INTO items_v2 (id, slot, kind, body, image_mime, image_bytes, encryption, lifetime,
    expires_at, created_at, updated_at, deleted_at, seq)
  SELECT id, slot, kind, body, image_mime, image_bytes, encryption, lifetime,
    expires_at, created_at, updated_at, deleted_at, seq
  FROM items;
  DROP TABLE items;
  ALTER TABLE items_v2 RENAME TO items;
  CREATE INDEX items_seq ON items (seq);
  CREATE INDEX items_expires_at ON items (expires_at);
  `,
];

/** スキーマの版の数（テストで使う）。 */
export const MIGRATION_COUNT = MIGRATIONS.length;

/** まだ当てていない版だけを、版ごとに 1 つのトランザクションで当てる。 */
export function migrate(storage: DurableObjectStorage, now: number = Date.now()): void {
  const sql = storage.sql;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const row = sql
    .exec<{ current: number | null }>("SELECT MAX(version) AS current FROM schema_migrations")
    .one();
  const current = row.current ?? 0;

  MIGRATIONS.forEach((statements, index) => {
    const version = index + 1;
    if (version <= current) return;
    storage.transactionSync(() => {
      sql.exec(statements);
      sql.exec("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", version, now);
    });
  });
}
