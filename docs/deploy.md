# 公開の手順（T-81）

kakitome を Cloudflare に公開する手順。アカウント、秘密の値、ドメインは人だけが扱う。
各手順の「する人」が「Claude」のものは、人が決めた値を伝えれば Claude が行う。

## 先に決めること

| 決めること | 中身 |
|---|---|
| 公開するドメイン | 例: `memo.example.com`。Cloudflare に置いてあるドメインのサブドメインにする |

ドメインは、あとから変えないものとして決める。パスキーはドメイン（RP ID）に結び付くので、変えると登録したパスキーがすべて使えなくなるため。

workers.dev のアドレス（`kakitome.<アカウント名>.workers.dev`）でも動く。ただし、ログインを絞る Rate Limiting のルール（手順 6）は自分のドメインにしかかけられないので、自分のドメインを使う。

## 前提

- Cloudflare のアカウントがあり、公開するドメインが Cloudflare に置いてある
- R2 を有効にしてある。R2 は無料の範囲で使えるが、有効にするときに支払い方法の登録を求められる
- Durable Object（SQLite）は、無料のプランで使える

## 手順

### 1. Cloudflare にログインする（する人: 人）

```bash
pnpm exec wrangler login
```

ブラウザが開くので、Cloudflare のアカウントで許可する。

### 2. 画像を置く R2 のバケットを作る（する人: 人）

```bash
pnpm exec wrangler r2 bucket create kakitome-images
```

バケットは公開しない。画像は Worker を通してだけ返す（design.md 6 章）。

### 3. 設定ファイルを公開するドメインに書き換える（する人: Claude）

ドメインを Claude に伝える。Claude が次を変える。

- `wrangler.jsonc` の `vars` の `RP_ID` を公開するドメインに、`ORIGINS` を `https://<ドメイン>` にする
- `wrangler.jsonc` に `routes`（`custom_domain: true`）を足し、Worker をそのドメインで動かす
- ローカルの開発と E2E は localhost で動かすため、`.dev.vars.example` に `RP_ID=localhost` と `ORIGINS=http://localhost:5173,http://localhost:5174` を足す。`.dev.vars` の値は `wrangler.jsonc` の `vars` より優先される

この変更は、`pnpm run check` と `pnpm run e2e` を通してからコミットする。人は、手元の `.dev.vars` にも同じ 2 行を足す。

### 4. 設定トークンを入れる（する人: 人）

```bash
openssl rand -base64 32
```

出てきた 44 文字を、パスワードマネージャーに保存する。続けて次を実行し、聞かれたらその値を貼り付ける。

```bash
pnpm exec wrangler secret put SETUP_TOKEN
```

設定トークンは、Claude との会話やリポジトリに貼らない。

### 5. 公開する（する人: 人）

```bash
pnpm run deploy
```

ビルドしてから `wrangler deploy` を動かす。終わったら `https://<ドメイン>/api/health` を開き、200 が返ることを確かめる。

### 6. ログインの API に Rate Limiting をかける（する人: 人）

Cloudflare のダッシュボードで、ドメインの「セキュリティ」→「WAF」→「レート制限ルール」を開き、ルールを 1 つ作る（無料のプランでは 1 つまで）。

| 項目 | 値 |
|---|---|
| 条件 | URI パスが `/api/auth/` で始まる |
| 数える単位 | IP アドレス |
| 上限 | 10 秒に 10 回 |
| 超えたとき | ブロックする（10 秒） |

Durable Object の中でも、ログインに 5 回続けて失敗したら 15 分締め出す（AC-8-12）。このルールは、その手前でも絞るためのもの（design.md 7 章）。

### 7. 最初の登録をする（する人: 人）

1. `https://<ドメイン>` を開き、「最初の登録」を押す
2. 手順 4 の設定トークンを入れ、パスキーを登録する（Proton Pass に保存する）
3. 回復コードが 10 個出るので、パスワードマネージャーに保存してから「書き留めました」を押す

設定トークンは 1 回使うと、二度と使えない。

### 8. 実機で確かめる（する人: 人）

[review/manual-checks.md](review/manual-checks.md) の表に沿って 4 OS で確かめ、結果を書き込む。

### 9. 大きなテキストの CPU 時間を測る（T-82）

公開したあとで行う。1MB と 4MB のテキストを追加して取得し、ダッシュボードの Worker の CPU 時間を記録する。

## うまくいかないとき

| 起きたこと | 確かめること |
|---|---|
| パスキーの登録やログインで失敗する | `RP_ID` と `ORIGINS` が、開いているアドレスと同じか |
| 「つながっていません」のまま、または追加や書き換えが断られる | `ORIGINS` が `https://<ドメイン>` か。WebSocket と書き込みのリクエストは、この値でオリジンを確かめる |
| 画像を送れない | 手順 2 のバケットの名前が `kakitome-images` か |
| 設定トークンが通らない | 32 文字以上か。一度使ったトークンではないか |
