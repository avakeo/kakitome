# kakitome

自分の端末どうしで、短いテキストや画像を書き留めて受け渡すメモボード（PWA）。Cloudflare の Worker、Durable Object、R2 で動く。

## 最初に読む文書

| 文書 | 中身 |
|---|---|
| [docs/requirements.md](docs/requirements.md) | 要件（何を、誰のために、何を作らないか） |
| [docs/spec.md](docs/spec.md) | 受け入れ条件（`AC-x-y`） |
| [docs/design.md](docs/design.md) | 構成、データ、API、脅威モデル、ADR |
| [docs/tasks.md](docs/tasks.md) | 作業の一覧（`T-xx`）と完了の定義 |

## コマンド

| コマンド | 中身 |
|---|---|
| `npm run dev` | 画面と Worker をローカルで動かす（vite + @cloudflare/vite-plugin） |
| `npm run check` | lint と format の確認（Biome）、型チェック、全テスト。コミットの前に必ず通す |
| `npm test` | テストだけ。`npx vitest run --project web`（画面）、`--project worker`（Worker と Durable Object）、`--project node`（scripts）で分けて動かせる |
| `npm run typecheck` | `wrangler types` で型を作ってから、web・worker・設定ファイルの 3 つを型チェックする |
| `npm run lint`、`npm run format` | Biome の検査と整形 |
| `npm run build`、`npm run size` | ビルドと、最初に読み込む JavaScript の大きさの検査（gzip で 50KB 以下） |

## ディレクトリ

| ディレクトリ | 中身 |
|---|---|
| src/domain/ | サーバーにも画面にも依らない関数（寿命、検証、変更の一覧）。Cloudflare の API を import しない |
| src/server/ | Worker（Hono のルート、認証、R2）。`index.ts` が入口で、Board もここから export する |
| src/board/ | Durable Object「Board」（SQLite、WebSocket、アラーム） |
| src/web/ | 画面（Preact） |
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

- 公開から 2 週間以上たった版だけを入れる。日付は今日の 2 週間前にする

  ```
  npm install --before=YYYY-MM-DD <パッケージ>
  ```

- `.npmrc` で版を固定している（`save-exact=true`）
- GitHub Actions の Action は、タグではなくコミットの SHA で固定する

## 気をつけること

- `worker-configuration.d.ts` は `wrangler types` が作る。手で書き換えず、コミットもしない
- Biome は Markdown を整形しない設定にしている（docs の表を崩さないため）
- Durable Object のスキーマを変えるときは、src/board/schema.ts の `MIGRATIONS` の末尾に版を足す。過去の版は書き換えない
- 秘密の値（設定トークンなど）は `.dev.vars`（ローカル）と `wrangler secret put`（本番）に置く。リポジトリには置かない
- ログに Cookie、Authorization ヘッダー、リクエストの本文、項目の中身を出さない
