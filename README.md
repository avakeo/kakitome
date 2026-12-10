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

### コマンドで公開する

リポジトリを git clone して公開する手順は、[docs/deploy.md](docs/deploy.md) に書いた。

## 開発する

コマンドとディレクトリの決まりは [CLAUDE.md](CLAUDE.md)、要件と仕様と設計は [docs/](docs/) にある。

```bash
pnpm install
pnpm run dev
```
