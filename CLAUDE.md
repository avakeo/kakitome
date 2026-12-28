# kakitome

自分の端末どうしで、短いテキストや画像を書き留めて受け渡すメモボード（PWA）。Cloudflare の Worker、Durable Object、R2 で動く。

## 最初に読む文書

| 文書 | 中身 |
|---|---|
| [docs/requirements.md](docs/requirements.md) | 要件（何を、誰のために、何を作らないか） |
| [docs/spec.md](docs/spec.md) | 受け入れ条件（`AC-x-y`） |
| [docs/design.md](docs/design.md) | 構成、データ、API、脅威モデル、ADR |
| [docs/tasks.md](docs/tasks.md) | 作業の一覧（`T-xx`）と完了の定義 |
| [docs/deploy.md](docs/deploy.md) | 公開の手順（T-81）。実機の確認は docs/review/manual-checks.md |

## コマンド

| コマンド | 中身 |
|---|---|
| `pnpm run dev` | 画面と Worker をローカルで動かす（vite + @cloudflare/vite-plugin） |
| `pnpm run check` | lint と format の確認（Biome）、型チェック、全テスト。コミットの前に必ず通す |
| `pnpm test` | テストだけ。`pnpm exec vitest run --project web`（画面）、`--project worker`（Worker と Durable Object）、`--project node`（scripts）で分けて動かせる |
| `pnpm run typecheck` | `wrangler types` で型を作ってから、web・worker・設定ファイルの 3 つを型チェックする |
| `pnpm run lint`、`pnpm run format` | Biome の検査と整形 |
| `pnpm run e2e` | E2E（Playwright、Chromium の仮想の認証器）。5174 番で開発サーバーを別に立て、保存先 `.wrangler/e2e-state` を毎回消して最初の登録から始める。初回は `pnpm exec playwright install chromium` が要る |
| `pnpm run prepare:selfhost` | デスクトップアプリに入れる公開の道具（Node、wrangler、Worker のビルド）を apps/desktop/src-tauri/selfhost/ に作る。ないと Rust のビルドが止まる。`desktop:dev` は先にこれを動かす |
| `pnpm run build`、`pnpm run size` | ビルドと、最初に読み込む JavaScript の大きさの検査（gzip で 50KB 以下） |

## ディレクトリ

| ディレクトリ | 中身 |
|---|---|
| src/domain/ | サーバーにも画面にも依らない関数（寿命、検証、変更の一覧）。Cloudflare の API を import しない |
| src/server/ | Worker（Hono のルート、認証、R2）。`index.ts` が入口で、Board もここから export する |
| src/board/ | Durable Object「Board」（SQLite、WebSocket、アラーム） |
| src/web/ | 画面（Preact） |
| e2e/ | E2E のテスト（Playwright）と、その設定に使う値 |
| scripts/ | ビルドの検査などのスクリプト。Node で直接動かす（`.ts` の import に拡張子を付ける） |

テストは、対象のファイルの隣に `*.test.ts` / `*.test.tsx` で置く。

## 作業の決まり

- 作業は docs/tasks.md の 1 つずつ行う。1 つの作業 = 1 コミット
- 先に落ちるテストを書き、落ちることを確かめてから実装する
- テスト名には受け入れ条件の ID を入れる（例: `AC-6-4 1回コピーで消える項目は、コピーしたら全端末から消える`）
- 作業の範囲の外は変えない。直したいところは docs/tasks.md の「気づいたこと」に書く
- テストを消したり、通るように書き換えたりしない
- 判断に迷ったら、推測で進めずに止めて聞く

## 依存の入れ方

- パッケージ管理は pnpm を使う。版は package.json の `packageManager` で固定していて、corepack が合わせる
- 公開から 2 週間以上たった版だけを入れる。pnpm-workspace.yaml の `minimumReleaseAge: 20160`（分）で、新しすぎる版は pnpm が入れない

  ```
  pnpm add <パッケージ>
  pnpm add -D <パッケージ>
  ```

- pnpm-workspace.yaml の `saveExact: true` で版を固定している
- インストール時のスクリプトは、pnpm-workspace.yaml の `allowBuilds` に書いたもの（esbuild、workerd）だけを動かす。足すときは `pnpm approve-builds <パッケージ>` を使う
- GitHub Actions の Action は、タグではなくコミットの SHA で固定する

## 気をつけること

- `worker-configuration.d.ts` は `wrangler types` が作る。手で書き換えず、コミットもしない
- Biome は Markdown を整形しない設定にしている（docs の表を崩さないため）
- Durable Object のスキーマを変えるときは、src/board/schema.ts の `MIGRATIONS` の末尾に版を足す。過去の版は書き換えない
- 秘密の値（設定トークンなど）は `.dev.vars`（ローカル）と `wrangler secret put`（本番）に置く。リポジトリには置かない
- ログに Cookie、Authorization ヘッダー、リクエストの本文、項目の中身を出さない
