# kakitome

自分の端末どうしで、短いテキストや画像を書き留めて受け渡すメモボード。mac・Windows・iOS・Android のブラウザ（PWA）と、mac・Windows のデスクトップアプリで使える。

サーバーは、使う人の Cloudflare のアカウントに立てる（Worker、Durable Object、R2）。1 つの kakitome を使うのは 1 人だけ。無料の範囲で動く。

## 使い始める

### デスクトップアプリで公開する

1. GitHub Releases から、自分の OS のアプリを入れる
2. アプリを開き、「Cloudflare に公開する」を押す
3. ブラウザで Cloudflare にログインし、許可する
4. 公開が終わるとブラウザで最初の登録の画面が開くので、パスキーを登録する
5. 出てきた回復コードを、パスワードマネージャーに保存する
6. スマホでは、アプリに出る QR コードを読み、パスキーでログインしてホーム画面に追加する

R2 をまだ有効にしていないアカウントでは、途中で止まって案内が出る。R2 を有効にするときは、無料の範囲で使う場合も、支払い方法の登録を求められる。

### アプリとサーバーの版が合わないとき

アプリを新しい版にしたとき、サーバーの API の版が合わなくなることがある。アプリは、つないだときに `/api/health` が返す版を見て、次のどれかを出す。

| 出るもの | すること |
|---|---|
| 「サーバーを更新する」 | 押して、前に公開したアカウントで Cloudflare にログインする。メモと画像、登録したパスキーは残る |
| 「`pnpm run deploy` を動かして更新してください」 | 手で公開したサーバー。公開したリポジトリを新しい版にして、`pnpm run deploy` を動かす |
| 「アプリを新しい版にしてください」 | サーバーのほうが新しい。アプリを新しい版にする |

### コマンドで公開する

リポジトリを git clone して公開する手順は、[docs/deploy.md](docs/deploy.md) に書いた。

## 開発する

コマンドとディレクトリの決まりは [CLAUDE.md](CLAUDE.md)、要件と仕様と設計は [docs/](docs/) にある。

```bash
pnpm install
pnpm run dev
```

## デスクトップアプリをリリースする

`v0.2.0` のようなタグを打つと、GitHub Actions（`.github/workflows/release.yml`）が mac（Apple Silicon と Intel）と Windows の版をビルドし、GitHub Releases に置く。アプリは最新のリリースの `latest.json` を見て、新しい版を知らせる。

最初の 1 回だけ、更新の署名の鍵を作る。秘密鍵はリポジトリにも会話にも出さない。

1. 鍵を作る

   ```bash
   pnpm --dir apps/desktop exec tauri signer generate -w ~/.tauri/kakitome.key
   ```

2. 秘密鍵とそのパスワードを、GitHub の secrets の `TAURI_SIGNING_PRIVATE_KEY` と `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` に入れる

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/kakitome.key
   ```

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   ```

3. 公開鍵（`~/.tauri/kakitome.key.pub` の中身）を、`apps/desktop/src-tauri/tauri.conf.json` の `plugins.updater.pubkey` に入れてコミットする。公開鍵がない版には、更新を確かめる部分が入らない

版を出すたびに、次をする。

1. `apps/desktop/src-tauri/tauri.conf.json` と `apps/desktop/src-tauri/Cargo.toml` の `version` を上げてコミットする
2. タグを打って push する。タグと版が合わないときと、公開鍵がないときは、ビルドの前に止まる

   ```bash
   git tag v0.2.0
   ```

   ```bash
   git push origin v0.2.0
   ```
