# 公開の手順（T-81）

kakitome を Cloudflare の workers.dev に、コマンドで手で公開する手順。アカウントと秘密の値は人だけが扱う。

デスクトップアプリを使う人は、この手順の代わりに、アプリを開いて「Cloudflare に公開する」を押せばよい（design.md 15 章、T-100〜T-109 で作る）。アプリから公開したサーバーは、版が合わなくなったらアプリの「サーバーを更新する」で更新する（T-108）。ここに書いた手順は、`kakitome.avakeo.workers.dev` のように、リポジトリから手で公開するときに使う。
各手順の「する人」が「Claude」のものは、人が値を伝えれば Claude が行う。

## 公開するアドレス

`https://kakitome.avakeo.workers.dev`。サブドメイン（`avakeo`）は Cloudflare のアカウントごとに 1 つ決まっている（2026-12-09 に workers.dev にすると決めた）。

パスキーはこのアドレス（RP ID）に結び付く。あとで自分のドメインに移すと、登録したパスキーは使えなくなり、新しい設定トークンで登録し直すことになる（項目は残る。AC-8-7）。

## 前提

- Cloudflare のアカウントがある
- R2 を有効にしてある。R2 は無料の範囲で使えるが、有効にするときに支払い方法の登録を求められる
- Durable Object（SQLite）は、無料のプランで使える

## 手順

### 1. Cloudflare にログインする（する人: 人）

```bash
pnpm exec wrangler login
```

ブラウザが開くので、Cloudflare のアカウントで許可する。

### 2. workers.dev のサブドメインを確かめる（する人: 人）

ダッシュボードの「Workers & Pages」を開き、右側に出ている「Subdomain」（`<サブドメイン>.workers.dev`）を見る。まだなければ、そこで作る。

サブドメインは秘密の値ではないので、Claude に伝えてよい。

### 3. 設定ファイルにサブドメインを入れる（する人: Claude）

`wrangler.jsonc` の `env.production.vars` にある `SUBDOMAIN` を、手順 2 のサブドメインに書き換える（2026-12-09 に `avakeo` にした）。

- 本番の設定は `env.production` に分けてあり、`pnpm run deploy` だけがこれを使う。ローカルの開発、テスト、E2E は今までどおり localhost で動く
- `pnpm run deploy` は、最初に `scripts/check-deploy-config.ts` で `SUBDOMAIN` が残っていないかを確かめ、残っていれば止まる

### 4. 画像を置く R2 のバケットを作る（する人: 人）

```bash
pnpm exec wrangler r2 bucket create kakitome-images
```

バケットは公開しない。画像は Worker を通してだけ返す（design.md 6 章）。

### 5. 設定トークンを入れる（する人: 人）

```bash
openssl rand -base64 32
```

出てきた 44 文字を、パスワードマネージャーに保存する。続けて次を実行し、聞かれたらその値を貼り付ける。

```bash
pnpm exec wrangler secret put SETUP_TOKEN --env production
```

設定トークンは、Claude との会話やリポジトリに貼らない。

### 6. 公開する（する人: 人）

```bash
pnpm run deploy
```

終わったら `https://kakitome.<サブドメイン>.workers.dev/api/health` を開き、200 が返ることを確かめる。

### 7. 最初の登録をする（する人: 人）

1. `https://kakitome.<サブドメイン>.workers.dev` を開き、「最初の登録」を押す
2. 手順 5 の設定トークンを入れ、パスキーを登録する（Proton Pass に保存する）
3. 回復コードが 10 個出るので、パスワードマネージャーに保存してから「書き留めました」を押す

設定トークンは 1 回使うと、二度と使えない。

### 8. 実機で確かめる（する人: 人）

[review/manual-checks.md](review/manual-checks.md) の表に沿って 4 OS で確かめ、結果を書き込む。

### 9. 大きなテキストの CPU 時間を測る（T-82）

公開したあとで行う。1MB と 4MB のテキストを追加して取得し、ダッシュボードの Worker の CPU 時間を記録する。無料枠の上限は 1 回のリクエストで 10ms（design.md の ADR-1）。

1. （する人: 人）ブラウザで kakitome を開いてログインし、設定の画面でテキストの上限を 4MB にする。もとの値は控えておく
2. （する人: 人）同じタブで開発者ツールのコンソールを開き、下のコードを貼って動かす。ASCII と日本語のテキストを 1MB と 4MB で 1 つずつ追加し、変更の一覧を取り、最後に消す。追加した項目は、寿命 10 分のスロット 7 に入る
3. （する人: 人）ダッシュボードの Workers & Pages → kakitome → Logs（Workers Logs）で、コンソールに出た時刻の `POST /api/items` と `GET /api/changes` の CPU 時間を読む
4. （する人: 人）設定の画面で、テキストの上限をもとの値に戻す
5. （する人: Claude）結果を下の表に書く。10ms を超えたものがあれば、テキストの最大値を下げるか、本文を JSON に包まずに送るかを決め、design.md に書く

```js
(async () => {
  const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const ulid = () => {
    let time = Date.now();
    let head = "";
    for (let i = 0; i < 10; i++) {
      head = B32[time % 32] + head;
      time = Math.floor(time / 32);
    }
    const rand = crypto.getRandomValues(new Uint8Array(16));
    return head + Array.from(rand, (b) => B32[b % 32]).join("");
  };
  const MIB = 1024 * 1024;
  const cases = [
    ["ASCII 1MB", "a".repeat(MIB)],
    ["日本語 1MB", "あ".repeat(Math.floor(MIB / 3))],
    ["ASCII 4MB", "a".repeat(4 * MIB)],
    ["日本語 4MB", "あ".repeat(Math.floor((4 * MIB) / 3))],
  ];
  const ids = [];
  for (const [label, body] of cases) {
    const id = ulid();
    const started = new Date().toISOString();
    const t0 = performance.now();
    const res = await fetch("/api/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, slot: 6, body, lifetime: "10m" }),
    });
    console.log(label, "POST", res.status, started, `${Math.round(performance.now() - t0)}ms`);
    if (res.ok) ids.push(id);
  }
  const started = new Date().toISOString();
  const t0 = performance.now();
  const res = await fetch("/api/changes?since=0");
  await res.text();
  console.log("GET /api/changes", res.status, started, `${Math.round(performance.now() - t0)}ms`);
  for (const id of ids) await fetch(`/api/items/${id}`, { method: "DELETE" });
  console.log("消しました", ids.length);
})();
```

コンソールに出る時間は、通信を含めた待ち時間で、CPU 時間ではない。CPU 時間は 3 のログで読む。

| リクエスト | CPU 時間 | 日付 |
|---|---|---|
| POST ASCII 1MB | | |
| POST 日本語 1MB | | |
| POST ASCII 4MB | | |
| POST 日本語 4MB | | |
| GET /api/changes（4 つ入った状態） | | |

## workers.dev にしたことで変わること

design.md 7 章では、はじめ、ログインの API（`/api/auth/*`）に Cloudflare の Rate Limiting のルールをかけると決めていた。このルールは自分のドメインにしかかけられないので、workers.dev では使えない。

- Durable Object の中の締め出し（5 回続けて失敗したら 15 分。AC-8-12）は、今までどおり働く
- 失敗の数は全体で 1 つなので、他人が失敗を続けると、持ち主も新しい端末でログインできない時間が続く。ログイン済みの端末は使える
- 代わりに、Worker の Rate Limiting の API（wrangler.jsonc の `ratelimits` の `AUTH_LIMITER`）で、`/api/auth/*` を IP ごとに 1 分 10 回までにしている。Cloudflare のダッシュボードでの設定は要らない
- 送信用の鍵で送る API（`/api/send`）も、同じ仕組み（`SEND_LIMITER`）で、鍵ごとに 1 分 30 回までにしている
- 1 つの IP からでも 5 回は失敗できるので、上の締め出しを他人に使われることは、これでは防げない

## 新しい版にする（する人: 人）

デスクトップアプリが「`pnpm run deploy` を動かして更新してください」と出したときも、この手順で更新する。設定トークンは入れ直さない。メモと画像、登録したパスキーは残る。

```bash
git pull
pnpm install
pnpm run deploy
```

## うまくいかないとき

| 起きたこと | 確かめること |
|---|---|
| パスキーの登録やログインで失敗する | `env.production.vars` の `RP_ID` と `ORIGINS` が、開いているアドレスと同じか |
| 「つながっていません」のまま、または追加や書き換えが断られる | `ORIGINS` が `https://kakitome.<サブドメイン>.workers.dev` か。WebSocket と書き込みのリクエストは、この値でオリジンを確かめる |
| 画像を送れない | 手順 4 のバケットの名前が `kakitome-images` か |
| 設定トークンが通らない | 32 文字以上か。一度使ったトークンではないか。`--env production` を付けて入れたか |
