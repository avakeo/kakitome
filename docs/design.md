# 設計

作成: 2026-12-07（段階 3）
元にする文書: [requirements.md](requirements.md)、[spec.md](spec.md)

この文書は、構成、データの形、API、同期、認証、セキュリティ（脅威モデル）、設計の判断の記録（ADR）を書く。受け入れ条件の ID（`AC-x-y`）は spec.md のもの。

---

## 1. 構成

```
 端末（4 OS のブラウザ、PWA）
   │  HTTPS（API、画像）   WSS（変わったという知らせだけ）
   ▼
 Cloudflare Worker（Hono）
   │  画面のファイルを配る（Workers Static Assets）
   │  認証の Cookie を確かめ、Origin を確かめる
   │  画像は R2 との間で流すだけ（中身を読まない）
   │
   ├──RPC──▶ Durable Object「Board」（1 個だけ）
   │           SQLite: 項目、設定、パスキー、セッション、回復コード、チャレンジ
   │           WebSocket（hibernation）で接続中の端末に知らせる
   │           アラームで寿命が来た項目を消す
   │
   └──────▶ R2（非公開のバケット）
               画像の元の版と縮小版
```

| 部品 | 使うもの | 役割 |
|---|---|---|
| 画面 | Preact、Vite、TypeScript、vite-plugin-pwa | 7 つのスロット、項目の追加・コピー・編集・削除、設定。縮小版の作成とメタデータの除去もここで行う |
| Markdown | marked、DOMPurify | 最初の読み込みに含めず、テキストの項目を表示するときに読み込む（AC-10-4） |
| API | Cloudflare Worker + Hono | 認証、入力の検証、Durable Object と R2 への振り分け |
| 保存と同期 | Durable Object 1 個（SQLite） | 使うのは 1 人なので、データはすべて 1 個に入れる。1 個の Durable Object は 1 件ずつ順に処理するので、同時の書き込みでおかしくならない |
| 画像 | R2 | 元の版と縮小版を置く。公開 URL は作らず、Worker を通してだけ取得する |
| パスキー | @simplewebauthn/server と @simplewebauthn/browser | WebAuthn の登録と検証。Workers で動くことは段階 5 で確かめる |

### サーバーに依らない部分

次の処理は、Cloudflare に依らない普通の TypeScript の関数にして、先にテストを書く。あとで Ubuntu などに移るときも、ここは書き直さない。

- 寿命の計算（いつ消えるか、もう消えているか）
- 入力の検証（テキストの大きさ、画像の形式、設定の範囲）
- 変更の一覧の組み立て（ある番号以降に変わった項目）
- 画像のメタデータの除去と縮小（ブラウザ側）

### 無料プランの制限との関係

2026-12-07 に Cloudflare の公式ドキュメントで確かめた値。

| 制限 | 値 | 設計への影響 |
|---|---|---|
| Worker が受け取れるリクエストの大きさ | 100MB（ドメインのプランで決まる） | 画像の上限の最大値を 90MB にする（AC-12-4）。縮小版とマルチパートの区切りの分を残す |
| Durable Object の SQLite の 1 行・1 値の大きさ | 8MB | テキストの上限の最大値を 4MB にする（AC-12-4）。E2EE を足すと Base64 で約 1.34 倍になるので、その分を残す |
| Worker の CPU 時間 | 1 リクエストあたり 10ms | 画像の処理（縮小、メタデータの除去、圧縮）はすべてブラウザで行う。サーバーは先頭の数バイトで形式を確かめるだけにする。パスキーの署名の検証は WebCrypto で 1ms 未満の見込み |
| Worker と Durable Object のリクエスト | どちらも 1 日 10 万 | 1 人なら足りる。WebSocket で受け取るメッセージは 20 件で 1 リクエストと数え、ping の自動応答は数えない |
| Durable Object の保存量 | アカウントで 5GB | テキストだけなので足りる |
| R2 | 10GB、書き込み 100 万回/月、読み出し 1,000 万回/月、転送は無料 | 寿命で消えるので足りる |
| アラーム | 1 個の Durable Object に 1 つだけ | 「次に寿命が来る時刻」に合わせ、処理のたびに次の時刻を入れ直す |
| WebSocket の接続ごとの添付データ | 16KB | セッション ID と期限だけを入れる |

---

## 2. データの形（Durable Object の SQLite）

### items（項目）

| 列 | 型 | 内容 |
|---|---|---|
| id | TEXT | ULID。端末が作る（送り直しても同じ項目になるように） |
| slot | INTEGER | 0〜6 |
| kind | TEXT | `text` / `image` |
| body | TEXT | テキストの中身。画像は NULL |
| image_mime | TEXT | `image/png` などの形式。テキストは NULL |
| image_bytes | INTEGER | 元の版の大きさ |
| encryption | TEXT | MVP は常に `none`。E2EE を足すときに `v1` などを足す（ADR-7） |
| lifetime | TEXT | `10m` / `1h` / `24h` / `once` |
| expires_at | INTEGER | 消える時刻（ミリ秒）。`once` は追加から 24 時間後。`forever`（無期限）は、JavaScript の Date で表せる最大の時刻 `NEVER`（8,640,000,000,000,000） |
| created_at, updated_at | INTEGER | ミリ秒 |
| deleted_at | INTEGER | 消した時刻。NULL なら生きている |
| seq | INTEGER | 変更の番号。追加・書き換え・削除のたびに、全体で 1 ずつ増える番号を振り直す |

- 消した項目は、すぐには行を消さない（墓石として残す）。ほかの端末が「消えた」ことを変更の一覧で知るため
- 墓石は 10 秒間は「元に戻す」に使える（AC-5-4）。その後、R2 の画像を消し、行の中身（body）を空にする
- 墓石の行は 25 時間残してから消す。`meta.min_seq` に、残っている一番古い番号を置く

### settings（設定。1 行だけ）

| 列 | 内容 |
|---|---|
| text_limit_bytes | 初期値 1MB、最大 4MB |
| image_limit_bytes | 初期値 15MB、最大 90MB |
| default_lifetime | 初期値 `24h` |

### 認証の表

| 表 | 主な列 | 内容 |
|---|---|---|
| credentials | id（credential ID）、public_key、counter、transports、label、created_at、last_used_at | パスキー。複数持てる |
| sessions | id、token_hash、label、created_at、last_used_at、expires_at、reauth_at、revoked_at | ログイン中の端末。生のトークンは置かず SHA-256 だけ。reauth_at は直近にパスキーで確かめ直した時刻 |
| recovery_codes | code_hash、used_at | 10 個。SHA-256 だけを置く |
| challenges | id、challenge、purpose、expires_at | WebAuthn のチャレンジ。5 分で切れ、1 回使ったら消す |
| auth_throttle | failures、first_failed_at、locked_until | ログインの失敗の回数（1 行） |
| used_setup_tokens | token_hash | 使い終わった設定トークン |
| meta | key、value | `seq`（最新の番号）、`min_seq` |

---

## 3. API

すべて `/api` の下。書き込みの API は、Origin ヘッダーが自分のオリジンと一致し、`Content-Type: application/json`（画像はマルチパート）のときだけ受け付ける。

### 認証

| メソッドとパス | 内容 | 必要な状態 |
|---|---|---|
| POST /api/auth/setup/options、/setup/verify | 設定トークンで最初のパスキーを登録する。既存のパスキー、セッション、回復コードを消し、回復コードを 10 個返す（AC-8-6、8-7、8-10） | 未使用の設定トークン |
| POST /api/auth/login/options、/login/verify | パスキーでログインし、Cookie を渡す | なし |
| POST /api/auth/recovery | 回復コードでログインする。reauth_at も今の時刻にする（AC-8-11） | なし |
| POST /api/auth/reauth/options、/reauth/verify | パスキーで確かめ直し、reauth_at を今の時刻にする | ログイン |
| GET /api/session | 今のセッション（端末名、期限、確かめ直した時刻）を返す。画面がログインしているかを知るのに使う（AC-8-1） | ログイン |
| POST /api/auth/logout | セッションを無効にし、WebSocket を切り、`Clear-Site-Data: "cache"` を返す（AC-8-14） | ログイン |
| GET /api/passkeys、POST /api/passkeys/options、POST /api/passkeys、DELETE /api/passkeys/:id | パスキーの一覧、追加、削除（AC-8-8、8-9） | 追加と削除は確かめ直してから 5 分以内 |
| POST /api/recovery-codes | 回復コードを作り直す（AC-8-13） | 確かめ直してから 5 分以内 |
| GET /api/sessions、DELETE /api/sessions/:id | ログイン中の端末の一覧と無効化（F13） | 無効化は確かめ直してから 5 分以内（自分自身はログアウトと同じ扱いで不要） |

### 項目と設定

| メソッドとパス | 内容 |
|---|---|
| GET /api/changes?since=<seq> | `seq` より後に変わった項目（墓石を含む）と、最新の `seq` を返す。`since` が `min_seq` より古いときは、生きている項目を全部返し、`reset: true` を付ける（AC-7-6） |
| POST /api/items | テキストの項目を追加する。id は端末が作る ULID |
| POST /api/items/image | 画像の項目を追加する。マルチパートで、元の版と縮小版と項目の情報を送る |
| PATCH /api/items/:id | テキストを書き換える。寿命の時間を数え直す（AC-6-3） |
| DELETE /api/items/:id | 墓石にする |
| POST /api/items/:id/restore | 10 秒以内なら元に戻す |
| POST /api/items/:id/consume | 「1 回コピーしたら消える」の項目を消す（AC-6-4）。ほかの寿命の項目では何もしない |
| GET /api/images/:id?v=thumb\|original | 画像を返す。寿命を過ぎた・消した項目なら 404 |
| GET /api/settings、PUT /api/settings | 設定の取得と保存（F12） |
| GET /api/ws | WebSocket への切り替え（4 章） |

### エラーの形

RFC 9457（Problem Details）の JSON にする。`type` で原因を分け、画面はそれを見て文言を出す（例: `text-too-large` なら上限の大きさを出す）。

---

## 4. 同期

1. **開いたとき**：`GET /api/changes?since=0` で全部取る。手元に `seq` を覚える（メモリだけ。オフライン対応は次の版）
2. **表示中**：WebSocket をつなぐ。サーバーは変更のたびに `{"type":"changed","seq":123}` だけを送る。端末は、手元の `seq` より新しければ `GET /api/changes?since=<手元の seq>` を呼ぶ
3. **裏に回ったとき**：`visibilitychange` で WebSocket を閉じる。タイマーも止める（AC-7-3、AC-10-2）
4. **画面に戻ったとき**：まず `/api/changes` を呼び、それから WebSocket をつなぎ直す（AC-7-4）
5. **切れたとき**：1、2、4、8 秒…と間をあけ、最大 30 秒の間隔でつなぎ直す。その間は「つながっていません」と出す（AC-7-5）

中身を WebSocket で送らない理由は ADR-5。

### 書き換えがぶつかったとき

同じ項目への書き換えは、Durable Object が届いた順に処理する。あとから届いたほうが残る（AC-5-5）。書き換えた端末は、応答で受け取った `seq` と中身で画面を更新する。

---

## 5. 寿命の処理

- 寿命の計算は `expiresAt(lifetime, updatedAt)` という関数 1 つにまとめる。`once` は 24 時間、`30d`（1 か月）は 30 日として計算する
- `forever`（無期限）は `expires_at` を `NEVER` にする。欄を NULL にしないのは、寿命を過ぎたかの判断（`now >= expires_at`）と並べ替えを、ほかの寿命と同じ式のまま使えるようにするため。アラームの時刻を決めるときは、`NEVER` の項目を数えない
- 寿命の値を増やすときは、items の `lifetime` の CHECK を変えるため、表を作り直す版をスキーマに足す（SQLite は CHECK を変えられない）
- API は、`expires_at` を過ぎた項目を返さない。アラームが遅れても、寿命を過ぎた項目は見えない（AC-6-6）
- 画面も、手元の時計で `expires_at` を過ぎた項目を隠し、残り時間を出す（AC-6-5）。手元の時計がずれていても、次の `/api/changes` でサーバーの判断にそろう
- アラームは「生きている項目の `expires_at`」「墓石が中身を空にする時刻」「墓石を消す時刻」のうち、一番早い時刻に入れる。アラームの処理では、時刻を過ぎたものを全部片付けてから、次の時刻を入れ直す
- 寿命で消すときも墓石にし、WebSocket で知らせる

---

## 6. 画像の流れ

### 端末で行うこと

1. 先頭のバイトで形式を確かめる（PNG・JPEG・GIF・WebP 以外は断る。AC-3-4）。拡張子や `File.type` は信用しない
2. メタデータを取り除く（AC-3-9）
   - JPEG：APP1（EXIF、XMP）、APP13（IPTC）、COM などの区画を取り除く。画素のデータは触らないので画質は落ちない
   - JPEG の EXIF の向き（Orientation）が 1 以外のときは、`createImageBitmap(..., { imageOrientation: "from-image" })` で向きを画素に反映してから描き直す。描き直すと画質がわずかに落ちるが、向きを保つほうを優先する（AC-3-10）
   - PNG：`eXIf`、`tEXt`、`iTXt`、`zTXt`、`tIME` のチャンクを取り除く
   - WebP：`EXIF`、`XMP ` のチャンクを取り除き、`VP8X` の印を直す
   - GIF：コメントとアプリケーションの拡張ブロックを取り除く（アニメーションのループの指定 `NETSCAPE2.0` は残す）
3. 設定の上限を超えていたら、Canvas で描き直して WebP（対応していなければ JPEG）にし、品質を下げながら上限以下にする（AC-3-8）。描き直した画像にはメタデータが残らない
4. 縮小版を作る（長い辺 480px の WebP）。一覧では縮小版だけを表示する（AC-10-3）
5. 元の版、縮小版、項目の情報をマルチパートで送る

### サーバーで行うこと

- 先頭のバイトで形式を確かめ直し、端末が名乗った形式と合わなければ断る
- 大きさは、受け取りながら数え、上限を超えたらその場で断る（Content-Length だけを信用しない）
- R2 には `images/<id>/original` と `images/<id>/thumb` で置く。バケットは公開しない
- 返すときは、確かめた形式を `Content-Type` に入れ、`X-Content-Type-Options: nosniff`、`Cache-Control: private, max-age=86400` を付ける。SVG は受け付けない（中にスクリプトを書けるため）

---

## 7. 認証の詳細

### パスキー（WebAuthn）

| 項目 | 値 | 理由 |
|---|---|---|
| RP ID | 公開するドメイン（例: `kakitome.example.com`）。設定ファイルで渡す | パスキーはドメインに結び付く。最初に固定すれば、あとで Tauri やネイティブのアプリを足しても同じパスキーを使える |
| 許可するオリジン | `https://<RP ID>` だけ（開発時は `http://localhost:<port>` を足す） | 別のオリジンで作られた署名を受け付けない |
| userVerification | `required` | 指紋・顔・PIN で本人を確かめたものだけを受け付ける |
| residentKey | `required` | ユーザー名を入れずに、パスキーを選ぶだけで入れるようにする |
| attestation | `none` | 認証器の機種は問わない。Proton Pass などのパスワードマネージャーも使える |
| アルゴリズム | ES256、RS256 | Windows Hello が RS256 を使うことがある |
| counter | 増えていなければ断る。ただし 0 のままのもの（同期されるパスキー）は許す | 複製された認証器を見つけるため。同期されるパスキーは counter を使わない |
| チャレンジ | 32 バイトの乱数。サーバーに置き、5 分で切れ、1 回使ったら消す。置いておくのは 50 個までで、超えたら古いものから消す | 古い応答の使い回しを防ぐ。ログインのオプションはログインしなくても呼べるので、数に上限を付ける |

### Tauri やネイティブのアプリを足すとき

- Tauri（mac、Windows）：14 章に書いた。システムのブラウザでパスキーを使い、結果を `http://127.0.0.1:<port>` への戻り先と PKCE で受け取る（RFC 8252）。Tauri の画面の中でパスキーを使わないのは、画面のオリジンが RP ID と合わないため
- iOS・Android のネイティブのアプリ：作らない（ADR-8）。作るときは、`apple-app-site-association` と `assetlinks.json` を置けば、同じ RP ID のパスキーを使える

### セッション

- トークンは 32 バイトの乱数。サーバーには SHA-256 だけを置く
- Cookie は `__Host-kakitome`、`HttpOnly; Secure; SameSite=Strict; Path=/`、期限はログインから 30 日（延ばさない。AC-8-4）
- 確かめ直し（reauth）が要る操作は、`reauth_at` が 5 分以内のときだけ通す
- 最後に使った時刻（last_used_at）は、書き込みを減らすため 1 分に 1 回だけ更新する

### 設定トークンと締め出されたとき

- 設定トークンは `wrangler secret put SETUP_TOKEN` で入れる。使ったらそのハッシュを `used_setup_tokens` に入れ、同じトークンは二度と使えない
- 設定トークンは 32 文字以上にする。短いものは、入っていても使わない（総当たりに弱いため）
- パスキーも回復コードもなくしたときは、新しい設定トークンを入れて登録し直す。パスキー、セッション、回復コードは消えるが、項目は残る（AC-8-7）。Cloudflare のアカウントは、もともとデータを読める立場なので、ここを最後の入り口にしても守りの強さは変わらない

### ログインの失敗の数え方

- パスキーのログイン、回復コードのログイン、設定トークンの失敗を合わせて数える
- 確かめる前に、上限未満のときだけ回数を 1 つ増やす。増やせなければ確かめずに 429 にする（同時に送られても 5 回を超えて試せない。AC-8-12）。Durable Object は 1 件ずつ処理するので、この順番がそのまま守られる
- 5 回目の失敗から 15 分は締め出す。成功したら 0 に戻す
- Workers の Rate Limiting（wrangler.jsonc の `ratelimits` の `AUTH_LIMITER`）で、`/api/auth/*` を IP ごとに 1 分 10 回までにし、Durable Object に届く前にも絞る。workers.dev ではドメインの WAF のルールを使えないため、Worker の中で絞る。超えたら 429 と `Retry-After: 60` を返す
- 失敗の数は全体で 1 つなので、他人が 5 回失敗すると、持ち主も 15 分は新しくログインできない。ログイン済みの端末は使えるので、AC-8-12 のとおり全体で数え、Rate Limiting で絞る（M3 のセキュリティレビューで決めた）

---

## 8. WebSocket の守り方

| 攻撃 | 守り方 |
|---|---|
| 別のサイトが、あなたの Cookie 付きで WebSocket をつなぐ（CSWSH） | ブラウザは WebSocket の接続に CORS をかけず、Cookie も送る。そのため、接続を受ける前に Origin ヘッダーを自分のオリジンと比べ、違えば 403 にする |
| ログインせずにつなぐ | 接続を受ける前にセッションを確かめ、だめなら 401（AC-8-2） |
| ログアウトや無効化の後も受け取り続ける | 接続ごとの添付データにセッション ID と期限を入れる。ログアウト、無効化、パスキーの登録し直しのときは、そのセッションの接続をコード 4001 で切る。知らせを送るたびに期限を確かめ、過ぎた接続も切る（AC-8-14、AC-13-2） |
| 接続を盗み見られる | 送るのは「変わった」と番号だけ。中身は認証付きの HTTP で取る |
| おかしなメッセージを送り込む | 端末から受け付けるのは ping だけ。ping は `setWebSocketAutoResponse` で答える。ほかのメッセージが来たら切る |
| つなぎまくる | 1 つのセッションでつなげるのは 5 本まで。超えたら古い接続から切る |

---

## 9. 画面とブラウザの守り方

- **CSP**：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' wss://<ドメイン>; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`。インラインのスクリプトは使わない
- **その他のヘッダー**：`Strict-Transport-Security`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`Permissions-Policy`（カメラ、マイク、位置情報を使わない）
- **テキストの表示**：Preact の文字の出力だけを使い、`dangerouslySetInnerHTML` は Markdown 表示の 1 か所だけにする（AC-2-6）
- **Markdown**：marked で HTML にし、DOMPurify で許可したタグと属性だけを残す。リンクは `http:`・`https:`・`mailto:` だけを許し、`target="_blank" rel="noopener noreferrer"` を付ける（AC-11-4）。外部の画像は CSP で読み込まない（開いただけで外部に知られるのを防ぐ）
- **Service Worker**：画面のファイルだけをキャッシュする。API の応答と画像はキャッシュしない
- **ログ**：Cookie、Authorization ヘッダー、リクエストの本文、項目の中身をログに出さない

---

## 10. 脅威モデル

### 守るもの

- 項目の中身（テキストと画像）。パスワードやトークンをコピーして渡す使い方も含む
- ログインの手段（パスキー、セッション、回復コード）

### 守れるもの

| 攻撃 | 守り方 | 受け入れ条件 |
|---|---|---|
| ログインせずに API、WebSocket、画像を使う | すべてのリクエストでセッションを確かめる。R2 は公開しない | AC-8-1〜8-3 |
| パスキーの応答の使い回し、別のサイトで作った署名 | チャレンジは 1 回だけ、5 分。オリジンと RP ID を検証する | AC-8-5 |
| 回復コードや設定トークンの総当たり | 確かめる前に失敗の回数を増やし、5 回で 15 分締め出す。Workers の Rate Limiting で、IP ごとにも絞る | AC-8-12 |
| 盗んだセッションで、持ち主のほかの端末を締め出す・パスキーを差し替える | パスキーの追加と削除、回復コードの作り直し、ほかの端末の無効化には、5 分以内の確かめ直しが要る | AC-8-8、8-13、13-3 |
| スマホをなくす | ほかの端末から、そのスマホのセッションを無効にできる。WebSocket もすぐに切れる | AC-13-2 |
| 別のサイトから書き込みの API を呼ぶ（CSRF） | `SameSite=Strict` の Cookie と、Origin ヘッダーの確認 | AC-8-2 |
| 別のサイトから WebSocket をつなぐ（CSWSH） | 接続を受ける前に Origin を確かめる | AC-8-2 |
| ログアウトの後も WebSocket で受け取り続ける | ログアウトと無効化で、その接続を切る | AC-8-14、13-2 |
| テキストや Markdown にスクリプトを書く（XSS） | 文字として出す。Markdown は DOMPurify を通す。CSP でインラインのスクリプトを止める | AC-2-6、11-4 |
| 画像に見せかけたファイル（SVG のスクリプト、HTML） | 先頭のバイトで形式を確かめる。SVG は受け付けない。`nosniff` を付ける | AC-3-4 |
| 画像から撮影した場所が知られる | 送る前にメタデータを取り除く | AC-3-9 |
| 共用の PC にキャッシュが残る | ログアウトで `Clear-Site-Data` を返す。Service Worker は画像と API をキャッシュしない | AC-8-14 |
| 大きすぎる入力で、保存量や処理を使い切らせる | サーバーで大きさを確かめる。上限には最大値がある。ログインしていない人は、そもそも送れない | AC-2-4、12-3、12-4 |

### 守れないもの

| 起こりうること | 理由 |
|---|---|
| Cloudflare のアカウントや Durable Object、R2 の中身を盗まれる | MVP は E2EE ではないので、中身をそのまま読まれる。寿命で消えるので、読まれるのは寿命の間に置いてあったものだけ。無期限の項目は、消すまで読まれうる。E2EE は次の版で足す（ADR-7） |
| ログイン中の端末を、ロックされていない状態で触られる | 30 日はログインし直さないので、画面を開けば中身が見える。端末のロックに頼る |
| マルウェアに感染した端末 | 画面に出た中身や、クリップボードを読まれる |
| クリップボードの履歴のアプリ | コピーした中身は、OS やほかのアプリの履歴に残ることがある。Web からは止められない |
| Proton Pass のアカウントを乗っ取られる | 同期されたパスキーを使われる。Proton Pass 側の 2 段階認証に頼る |

### 範囲外とした判断

| 判断 | 理由 |
|---|---|
| E2EE は次の版 | 鍵を端末どうしで渡す方法（パスキーの PRF 拡張か、合言葉か）を決める必要があり、MVP には大きい。データの形には備えを入れた（ADR-7） |
| 監査ログを作らない | 使うのは 1 人で、ログイン中の端末の一覧で足りる |
| パスワードのログインを作らない | パスキーと回復コードで足りる。パスワードは使い回しや総当たりの的になる |

---

## 11. テストの方針

| 種類 | 道具 | 対象 |
|---|---|---|
| ユニット | Vitest | 寿命の計算、入力の検証、変更の一覧、メタデータの除去（位置情報入りのテスト画像を用意する） |
| Worker と Durable Object | Vitest + @cloudflare/vitest-pool-workers | API、認証、失敗の数え方、アラーム、WebSocket の Origin と認証 |
| E2E | Playwright | 画面の操作、2 つのタブでの同期、パスキー（Chrome の仮想の認証器を使う） |
| 大きさの検査 | ビルドの後のスクリプト | 最初に読み込む JavaScript が gzip で 50KB 以下か（AC-10-1） |
| 手 | 4 OS の実機 | PWA の追加、コピー、Proton Pass でのパスキー |

テスト名には受け入れ条件の ID を入れる（例: `AC-6-4 1回コピーで消える項目は、コピーしたら全端末から消える`）。

---

## 12. ディレクトリの案

```
src/
  domain/      サーバーに依らない関数（寿命、検証、変更の一覧）
  server/      Worker（Hono のルート、認証、R2）
  board/       Durable Object（SQLite、WebSocket、アラーム）
  web/         画面（Preact）
    image/     メタデータの除去、縮小、圧縮
tests/         Worker と Durable Object のテスト、E2E
docs/
```

細かい分け方は段階 4（計画）と段階 5（土台）で決める。

---

## 13. 設計の判断の記録（ADR）

### ADR-1. Cloudflare だけで動かす

- **決定**：Cloudflare（Workers、Durable Objects、R2）だけで動かす
- **理由**：無料枠で 0 円、運用がいらない。WebSocket を hibernation で待てば、待っている間は料金がかからず、「軽く、表示中だけつなぐ」という要件に合う
- **選ばなかった案**
  - Ubuntu 1 台（Hono + Bun + SQLite）：どこでも通じる構成だが、OS の更新、バックアップ、外部への公開を自分で行う必要がある
  - 両方で動く作り：乗り換えられるが、保存先の抽象化の分だけ作業が増え、WebSocket の部分は環境の差が大きい。代わりに、サーバーに依らない関数を分けておき、移るときの作り直しを外側だけに抑える
- **困ること**：Cloudflare から離れにくい。無料枠の CPU 時間（10ms）に収める必要がある。特に、上限に近い大きなテキスト（数 MB）の JSON の解析が 10ms を超えるおそれがある。段階 6 で実際に測り、超えるならテキストの最大値を下げるか、本文を JSON に包まずに送る

### ADR-2. 保存先は Durable Object 1 個（D1 は使わない）

- **決定**：項目、設定、認証の情報を、1 個の Durable Object の SQLite に入れる
- **理由**：WebSocket で全端末に知らせるには、どのみち Durable Object が要る。1 個に全部を入れれば、届いた順に 1 件ずつ処理され、同時の書き込みや失敗の数え方を条件付きの更新で書かなくてよい。アラームで、寿命が来た時刻ちょうどに消せる
- **選ばなかった案**
  - D1 だけ：WebSocket で知らせられない
  - D1 + Durable Object：置き場所が 2 つになり、ずれたときの扱いが増える。D1 は SQL を打って中身を見やすいが、この利点だけでは足りない
- **困ること**：中身を本番で直接見にくい。1 個の Durable Object に負荷が集まるが、使うのは 1 人なので問題にならない

### ADR-3. ログインはパスキーと回復コード

- **決定**：パスキー（WebAuthn）と回復コード。パスワードは使わない。最初の登録と締め出されたときは設定トークンで行う
- **理由**：パスワードは使い回しや総当たりの的になる。Proton Pass で 4 OS ともパスキーが同期される。RP ID を固定しておけば、Tauri やネイティブのアプリでも同じパスキーを使える
- **選ばなかった案**
  - パスワードと Cookie：作る量は少ないが、上の理由で守りが弱い
  - Cloudflare Access：コードを書かずに済むが、iOS のホーム画面から開いた PWA ではログインの往復が使いにくいことがある。認証を自分で作る練習にもならない

### ADR-4. 同時の書き換えは、あとから届いたほうを残す

- **決定**：Durable Object に届いた順に処理し、あとのほうを残す
- **理由**：使うのは 1 人で、2 台で同じ項目を同時に書き換えることはまずない。CRDT（Yjs）を入れると、gzip で 20KB 前後増え、最初の読み込みの上限（50KB）の半分ちかくを使う
- **選ばなかった案**：OT（Google Docs の方式）、CRDT（Yjs、Automerge）。困ったら CRDT に変える

### ADR-5. WebSocket では「変わった」とだけ知らせ、中身は HTTP で取る

- **決定**：WebSocket で送るのは番号だけ。中身は `GET /api/changes` で取る
- **理由**：開いたとき、画面に戻ったとき、つなぎ直したときの取り方と、WebSocket で知らせを受けたときの取り方が同じになる。取りこぼしがあっても、次に取ったときに追いつく。WebSocket の接続を盗み見られても、中身は漏れない。WebSocket をやめてポーリングに戻すときも、知らせの部分を差し替えるだけで済む
- **選ばなかった案**：WebSocket で中身まで送る。1 往復少ないが、取りこぼしたときの扱いと、中身の通り道が 2 つになる

### ADR-6. 画面は Preact

- **決定**：Preact + Vite
- **理由**：React と同じ書き方で、本体は約 4KB。最初の読み込みを gzip で 50KB 以下にする目標（AC-10-1）に収めやすい
- **選ばなかった案**：React（約 45KB で目標を圧迫する）、Svelte（小さいが、書き方を新しく覚える）、素の DOM（部品が増えると読みにくい）

### ADR-7. E2EE は次の版。データの形には備えを入れる

- **決定**：MVP は E2EE にしない。項目に `encryption` の欄を置き、MVP では常に `none` にする
- **理由**：E2EE には、鍵を端末どうしで渡す方法を決める必要がある。候補はパスキーの PRF 拡張（Proton Pass が対応しているかは未確認）と、端末ごとに入れる合言葉。MVP には大きい
- **備え**：サーバーは中身を読まない作りにする（縮小版もメタデータの除去もブラウザで行う）。大きさの上限は、暗号文が Base64 で約 1.34 倍になる分を見込んで決めた（テキストの最大 4MB）。E2EE を足すときは、`encryption = "v1"` の項目を増やすだけで済み、今あるデータを移し替えなくてよい

### ADR-8. デスクトップアプリは Tauri で、画面をアプリに入れて API を呼ぶ

- **決定**：mac と Windows のメニューバー（通知領域）に常駐するアプリを、Tauri 2 で作る。画面のファイル（src/web をビルドしたもの）はアプリに入れ、サーバーとは API だけでやり取りする。iOS と Android は PWA のまま使う（2026-12-09 に決定）
- **理由**：
  - 窓を開くたびにネットから画面を読み込まないので、すぐ開く。電波がなくても画面は出る
  - アプリの機能（クリップボード、鍵の保管場所）を呼べるのが、アプリに入れた画面だけになるので守りやすい
  - Tauri は OS の WebView を使うので、Electron より小さく軽い。画面は PWA と同じコードを使い回せる
- **ほかの案**：
  - 公開した URL を窓に表示する：画面の更新は `pnpm run deploy` だけで済む。ただし窓の中ではパスキーを使いにくく、外から読み込んだページにアプリの機能を触らせない設定が欠かせない
  - Electron：Chromium を同梱するので、大きく重い。要件の「端末のリソースをなるべく使わない」に合わない
  - Swift と C# で別々に作る：2 つのコードを保つことになる
  - Tauri のモバイル版：スマホには常駐の場所がなく、中身は PWA とほぼ同じになる。iOS で入れ続けるには Apple の開発者登録（年 99 ドル）が要る
- **代わりに受け入れること**：画面を変えたら、アプリの新しい版を配る（Tauri の自動更新を使う。14 章）。サーバーには、Cookie の代わりのトークンで確かめる道を足す

### ADR-9. アプリのログインは、認可コードと PKCE で、サーバーが管理するトークンを渡す

- **決定**：アプリはシステムのブラウザでログインの画面を開き、パスキーで確かめた結果を、1 回だけ使える認可コードとして `http://127.0.0.1:<port>` に返す。アプリは PKCE の検証値と引き換えに、アクセストークン（15 分）とリフレッシュトークン（30 日）を受け取る。どちらも乱数で、サーバーは SHA-256 だけを置く（2026-12-09 に決定）
- **理由**：
  - 窓の中ではパスキーを使えないので、ブラウザで確かめる必要がある（7 章）
  - トークンを JWT にせずサーバーで管理するのは、ほかの端末から無効にしたとき、次のリクエストから 401 にするため（AC-13-2、AC-14-8）
  - PKCE があれば、同じ PC のほかのアプリが戻り先の認可コードを盗み見ても、トークンに換えられない
- **代わりに受け入れること**：アクセストークンを確かめるたびに Durable Object を読む。Cookie のセッションと同じ数なので、無料枠に収まる

### ADR-10. アプリからの公開は、アプリに入れた wrangler で行う

- **決定**：デスクトップアプリに Node の実行ファイルと wrangler を入れ、アプリが `wrangler login` から `wrangler deploy` までを順に動かす。ログインは wrangler の OAuth（Cloudflare 自身のクライアント）を使う（2026-12-11 に決定）
- **理由**：
  - 使う人は Cloudflare にログインするだけで済み、Node や wrangler を入れなくてよい
  - Cloudflare の公開の OAuth クライアントを自分で作るには、配る側のドメインで DNS の確認が要り、ドメインの費用がかかる。wrangler のクライアントなら要らない
  - 手で公開するとき（`pnpm run deploy`）と同じ道具なので、Durable Object の移行や画面のファイルのアップロードを自分で書かなくてよい
- **ほかの案**：
  - 「Deploy to Cloudflare」ボタン：R2 と Durable Object を自動で作り、Workers Builds までつなぐ。ただし GitHub か GitLab のアカウントと、公開したリポジトリが要る。秘密の値を設定ページで入れられるかは、公式ドキュメントに書かれていない。`env.production` を使えるかも書かれていない
  - 自作の OAuth クライアントで Cloudflare の API を呼ぶ：アプリは軽くなるが、上のドメインの費用がかかる。`127.0.0.1` への戻り先を使えるか、R2 や Workers のスコープがあるかも、公式ドキュメントに書かれていない
  - 使う人が API トークンを作って貼る：ログインだけでは終わらない
  - Workers Builds だけ：自分の公開は楽になるが、ほかの人が立てる仕組みにはならない
- **代わりに受け入れること**：配るファイルが Node と wrangler の分（展開して約 400MB）大きくなる。wrangler の版はアプリの版に合わせて固定し、Worker を更新するときもアプリから行う

---

## 14. デスクトップアプリ（Tauri。次の版）

ADR-8、ADR-9 で決めた形。受け入れ条件は spec.md の F14。ここに書いた Tauri の細かい値（オリジン、プラグインの名前）は、T-90 で公式ドキュメントと照らし合わせる。

### 構成

```
 デスクトップアプリ（Tauri 2、mac・Windows）
 ├─ 画面（WebView）: src/web を、デスクトップ用の設定でビルドしたもの
 │    API は https://kakitome.avakeo.workers.dev に Authorization: Bearer で送る
 │    画像は fetch で取り、blob: の URL で表示する（<img> は Authorization を送れないため）
 │    WebSocket は、1 回だけ使えるチケットを URL に付けてつなぐ
 │
 └─ Rust の部分
      トレイのアイコン、窓の開け閉め、ショートカットキー、自動起動
      ログイン（127.0.0.1 で待ち受け、PKCE）、トークンの保管と更新（OS の鍵の保管場所）
      クリップボード（テキストと画像）、リンクをシステムのブラウザで開く
```

| 部品 | 使うもの | 役割 |
|---|---|---|
| トレイと窓 | Tauri の tray、tauri-plugin-positioner | アイコンのそばに、枠のない窓を出す。窓の外を押したら隠す。mac は Dock に出さない（ActivationPolicy::Accessory） |
| ショートカットキー | tauri-plugin-global-shortcut | Cmd+Shift+K（Windows は Ctrl+Shift+K）で開け閉めする（AC-14-3） |
| 自動起動 | tauri-plugin-autostart | 設定で切れる（AC-14-12） |
| クリップボード | tauri-plugin-clipboard-manager | テキストと画像をコピーする（AC-14-5）。WebView のクリップボードは、OS によって画像を扱えないため |
| 外のリンク | tauri-plugin-opener | `https:`・`http:`・`mailto:` だけを、システムのブラウザで開く（AC-14-11） |
| トークンの保管 | keyring（Rust） | リフレッシュトークンを、mac はキーチェーン、Windows は資格情報マネージャーに置く（AC-14-9） |
| 更新 | tauri-plugin-updater | GitHub Releases に置いた新しい版を、署名を確かめてから入れる（AC-14-14） |

### ログインの流れ

1. アプリが、PKCE の検証値（32 バイトの乱数）と `state` を作り、127.0.0.1 の空いている番号で待ち受ける
2. アプリが、システムのブラウザで `https://<RP ID>/app-login?port=<番号>&state=<state>&code_challenge=<S256>&device=<mac|windows>` を開く
3. ブラウザの画面が「kakitome アプリ（mac）にログインを許可します」と出し、パスキーで確かめる。ブラウザでログイン済みでも、ここでは必ずパスキーを使う（AC-14-7）
4. サーバーが、認可コード（32 バイト、60 秒、1 回だけ）を作り、`code_challenge` と番号に結び付けて置く。ブラウザは `http://127.0.0.1:<番号>/callback?code=<コード>&state=<state>` に移る
5. アプリが `state` を確かめ、`POST /api/app/token` に認可コードと検証値を送る。サーバーは検証値の SHA-256 が `code_challenge` と合うときだけ、アクセストークンとリフレッシュトークンを返す
6. アプリは待ち受けを閉じる。待ち受けは 5 分で切れ、受け付けるのは `state` が合う 1 回だけ

確かめ直し（AC-14-10）も同じ流れで行い、`purpose=reauth` を付ける。戻ってきた認可コードは、そのアプリのセッションの `reauth_at` を今の時刻にするだけで、新しいトークンは作らない。

### トークン

| 種類 | 長さ | 置き場所 | 期限 |
|---|---|---|---|
| アクセストークン | 32 バイトの乱数 | Rust のメモリ。画面には、API を呼ぶ直前に IPC で渡す | 15 分 |
| リフレッシュトークン | 32 バイトの乱数 | OS の鍵の保管場所。画面には渡さない | ログインから 30 日（延ばさない。AC-8-4 と同じ） |

- `POST /api/app/refresh` でアクセストークンを作り直すたびに、リフレッシュトークンも作り直す。使い終わったリフレッシュトークンがもう一度来たら、盗まれたとみなしてセッションごと無効にする
- アプリのログインは `sessions` の 1 行として置き、`kind = 'app'` で見分ける。ログイン中の端末の一覧にも出る（AC-14-8）。無効にすると、アクセストークンもリフレッシュトークンも使えなくなる
- `sessions` に `kind` とリフレッシュトークンの欄を足すため、スキーマの版 3 を足す

### サーバーに足す API

| メソッドとパス | 内容 | 必要な状態 |
|---|---|---|
| GET /app-login | ブラウザで開くログインの画面。`port` は 1024〜65535 の数だけ、戻り先は `http://127.0.0.1:<port>/callback` だけにする | なし |
| POST /api/app/authorize/options、/authorize/verify | パスキーで確かめ、認可コードを返す | なし（パスキーで確かめる） |
| POST /api/app/token | 認可コードと検証値で、トークンを返す | 認可コード |
| POST /api/app/refresh | トークンを作り直す | リフレッシュトークン |
| POST /api/ws/ticket | WebSocket のチケット（30 秒、1 回だけ）を返す | Bearer |

- これまでの API は、Cookie か `Authorization: Bearer` のどちらかで確かめる
- Bearer のリクエストには、ブラウザが勝手に付ける資格情報がないので、CSRF の Origin の確認はしない。代わりに CORS で、アプリのオリジン（mac は `tauri://localhost`、Windows は `http://tauri.localhost`）だけに `Authorization` ヘッダーを許す。資格情報付きの CORS（`Access-Control-Allow-Credentials`）は許さない
- トークンの API（`/api/app/token` と `/api/app/refresh`）は、アプリ（Rust）が直接呼ぶので Origin が付かない。Cookie を使わず、本文の認可コードと PKCE の検証値、またはリフレッシュトークンで確かめるので、Origin の確認はしない。ほかの書き込みの API は、これまでどおり Origin を確かめる
- WebSocket は、チケットで確かめるときもアプリのオリジンだけを受け付ける

### 窓を閉じているとき

- 窓を隠したら WebSocket を切り、タイマーも止める（AC-14-13）。Rust が窓の表示と非表示を画面に知らせる
- 窓を開いたら、最新を取りに行き、WebSocket をつなぐ（AC-14-6）。アクセストークンが切れていれば、先に作り直す

### アプリの守り方

| 攻撃 | 守り方 |
|---|---|
| 同じ PC のほかのアプリが、戻り先の認可コードを盗み見る | PKCE。検証値を知らなければトークンに換えられない。認可コードは 60 秒、1 回だけ |
| 悪いサイトが、ログインの画面を使って認可コードを外へ送らせる | 戻り先は `http://127.0.0.1:<port>/callback` だけ。ほかの戻り先は受け付けない |
| 画面に入り込んだスクリプト（XSS）が、トークンを盗む | リフレッシュトークンは画面に渡さない。盗まれうるのは 15 分のアクセストークンだけ。CSP で外のスクリプトと接続先を絞る |
| 画面の中から、外のページに移らされる | 窓の中の移動は、アプリに入れた画面だけにする。ほかの URL はシステムのブラウザで開く |
| 画面から、アプリの機能を広く使われる | Tauri の capabilities で、使う命令だけを許す。シェルを開く命令は入れない。リリースの版では開発者ツールを閉じる |
| リフレッシュトークンを盗まれる | 作り直しのたびに替え、使い回しが来たらセッションごと無効にする。ほかの端末から無効にもできる |
| 偽の更新を入れさせる | 更新のファイルは、Tauri の更新用の鍵で署名を確かめる。秘密鍵は GitHub の secrets に置く |

アプリの CSP は `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src https://<RP ID> wss://<RP ID> ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'` にする。

### ビルドと配り方

- アプリのコードは `apps/desktop/` に置く（Tauri の設定と Rust の部分）。画面は src/web を使い、`vite build --mode desktop` でデスクトップ用の設定（API の宛先、Bearer、blob: の画像）にする
- GitHub Actions で、タグを打ったら mac（Apple Silicon と Intel）と Windows の版をビルドし、GitHub Releases に置く。署名（Apple、Microsoft）はしない。更新の署名だけはする
- リリースは `.github/workflows/release.yml`。下書きのリリースを作り、3 つのビルドがそこに置き、最後に下書きをやめる。tauri-action が更新の `latest.json` を置き、アプリは `https://github.com/avakeo/kakitome/releases/latest/download/latest.json` を見る
- 更新の公開鍵は `tauri.conf.json` に置く（公開してよい値）。秘密鍵は GitHub の secrets にだけ置く。公開鍵がない開発のビルドでは、更新の部品を入れない。タグとアプリの版が合わないときと、公開鍵がないときは、`scripts/check-release.ts` がビルドの前に止める
- Rust のテストは `cargo test` で動かし、CI に足す

### テストの方針

| 種類 | 道具 | 対象 |
|---|---|---|
| サーバー | Vitest + @cloudflare/vitest-pool-workers | 認可コード、PKCE、トークンの作り直しと使い回しの検出、Bearer と CORS、WebSocket のチケット |
| 画面 | Vitest | デスクトップ用の設定での API の呼び方、窓の表示と非表示での接続の切り替え、外のリンクの開き方 |
| Rust | cargo test | 待ち受けの戻り先の解析と `state` の確認、PKCE の値、トークンの保管（鍵の保管場所は差し替えて確かめる） |
| 手 | mac と Windows の実機 | トレイ、窓、ショートカットキー、クリップボード、自動起動、更新 |

---

## 15. アプリからの公開（次の版）

ADR-10 で決めた形。受け入れ条件は spec.md の F15。wrangler の動き（スコープ、サブドメインの取り方、秘密の値の入れ方）は、T-100 で本物のアカウントを使って確かめ、違えばここを直す。

### 構成

```
 デスクトップアプリ（Tauri 2）
 ├─ 画面: 公開の画面（段階の表示、止まったときの案内、QR コード）
 └─ Rust の部分: 公開の手順を順に動かす（setup モジュール）
      │  子のプロセスとして動かす
      ▼
    アプリに入れた Node + wrangler
      │  WRANGLER の設定の置き場所は、アプリ専用の一時フォルダーにする
      ▼
    Cloudflare（その人のアカウント）
      R2 のバケット、Worker と Durable Object、秘密の値 SETUP_TOKEN
```

アプリに入れるもの:

| もの | 中身 |
|---|---|
| Node | wrangler を動かす実行ファイル。ビルドに使った Node をそのまま入れる（約 130MB）。OS と CPU ごとにビルドする |
| wrangler | package.json と同じ版。`node_modules` ごと入れる（約 270MB）。wrangler は起動のときに workerd を読むので、公開にしか使わなくても外せない |
| Worker のビルド | `pnpm run build:selfhost`（`CLOUDFLARE_ENV=selfhost vite build`）で作った Worker と画面のファイル、ビルドが書き出す wrangler の設定。アプリの版と同じコミットから作る |

### 公開の手順

アプリの Rust が、次の順に動かす。各段階は、終わっていれば飛ばす（AC-15-8）。

| 段階 | すること | 終わっているかの見分け方 |
|---|---|---|
| 1. ログイン | `wrangler login --scopes account:read user:read workers:write workers_scripts:write offline_access` を動かす。ブラウザが開き、許可すると wrangler が `localhost:8976` で受け取る | `wrangler whoami` が通る |
| 2. アカウント | `wrangler whoami --json` でアカウントの一覧を取る。2 つ以上なら画面で選ばせる（AC-15-3） | 選んだアカウントの ID を覚えている |
| 3. サブドメイン | `wrangler auth token` のトークンで `GET /accounts/<ID>/workers/subdomain` を呼ぶ。ないときは止まる（AC-15-8） | 取れたサブドメインを覚えている |
| 4. 同じ名前の確認 | `GET /accounts/<ID>/workers/scripts/kakitome` が 404 でなければ止まる（AC-15-7） | 自分がこの手順で公開した Worker なら、覚えている印で見分けて続ける |
| 5. バケット | `wrangler r2 bucket create kakitome-images`。R2 が有効でないエラーなら止まる（AC-15-8）。すでにあれば、そのまま使う | `wrangler r2 bucket info kakitome-images` が通る |
| 6. 設定トークン | 32 バイトの乱数を Base64url で作る。アプリ専用の一時フォルダーに、持ち主だけが読める JSON の秘密の値のファイルとして書く | 段階 7 が終わるまでメモリに持つ |
| 7. 公開 | `wrangler deploy --config <Worker のビルド>/wrangler.json --name kakitome --var RP_ID:<アドレスのホスト> --var ORIGINS:https://<アドレスのホスト> --secrets-file <段階 6 のファイル>`。終わったら秘密の値のファイルを消す | `GET https://<アドレス>/api/health` が 200 |
| 8. 最初の登録 | システムのブラウザで `https://<アドレス>/#setup-token=<トークン>` を開く（AC-15-6）。トークンをメモリから消す | 次の段階へ |
| 9. 後片付け | `wrangler logout` を動かし、一時フォルダーを消す。失敗で止まったときも行う（AC-15-9） | なし |

- サブドメインはアカウントごとに決まり、アドレスは `kakitome.<サブドメイン>.workers.dev` になる（AC-15-4）
- 段階 1〜8 のどこかで止まったら、段階 9 を行ってから止まった理由を出す。「続ける」を押すと段階 1 からやり直すが、作り終えたものは飛ばす。ログインはやり直しになる
- 同じ名前の Worker を上書きしないので、手で公開した `kakitome.avakeo.workers.dev` をアプリが壊すことはない
- 終わったら、アドレスをアプリの設定ファイルに保存する。設定トークンとログインの情報は保存しない

### 設定トークンの渡し方

- 最初の登録の画面は、アドレスの `#setup-token=` を読んで入力欄に入れ、すぐに `history.replaceState` でアドレスから消す。`#` より後ろはサーバーに送られないので、Worker のログにも残らない
- トークンは 1 回使うと無効になる（AC-8-6）。ブラウザの履歴に残っても、登録が終わったあとは使えない
- 公開のあと持ち主が登録しないまま放っておくと、トークンを知る人だけが登録できる状態が続く。トークンを知るのは、そのときのアプリとブラウザだけ

### Worker の設定を、配る形にする

- 今の `env.production` は `avakeo` のアドレスを書いているので、手で公開するときだけ使う
- 配る形の設定は `env.selfhost` に分け、`RP_ID` と `ORIGINS` を書かない。アプリが `--var` で渡す。`scripts/check-deploy-config.ts` は、`env.selfhost` に `RP_ID` と `ORIGINS` がないことを確かめる
- `vars` を書かない Worker は、`RP_ID` が空になる。空なら、Worker はすべてのリクエストに 503 を返す（つなぎ間違いに気づけるように）

### アプリがつなぐサーバーを、あとから決める

今のアプリは、つなぐ先を `kakitome.avakeo.workers.dev` に固定している（Rust の `API_BASE`、画面の `DESKTOP_API_BASE`、CSP）。これを、アプリの設定ファイルに置いたアドレスに変える。

- Rust の部分が設定ファイル（アプリのデータのフォルダーの `server.json`）を読み、画面には起動のときに IPC で渡す
- CSP の `connect-src` は `https://*.workers.dev wss://*.workers.dev` にする。CSP の書き方では、アカウントのサブドメインの部分を固定できないため。画面が呼ぶ宛先は、Rust から渡したアドレスだけにする
- 入れられるアドレスは `https://<名前>.<サブドメイン>.workers.dev` の形だけ（AC-15-10）。ほかのドメインは扱わない（要件）
- つなぐ先を変えると、鍵の保管場所のトークンも消す（AC-15-12）

### スマホへのつなぎ込み

- 公開のあとと設定の画面で、`https://<アドレス>/` の QR コードを出す（AC-15-11）
- QR コードは画面（TypeScript）で作り、外のサービスを使わない。最初に読み込む JavaScript に入れないよう、出すときに読み込む（AC-10-1）
- スマホでは、開いた画面でパスキーでログインし、ホーム画面に追加する。パスキーは Proton Pass などで同期しておく

### 守り方

| 起こりうること | 守り方 |
|---|---|
| アプリが使う Cloudflare のログインを盗まれる | スコープを公開に要るものだけにする。wrangler の設定はアプリ専用の一時フォルダーに置き、終わったら `wrangler logout` して消す。PC にふだんの wrangler のログインがあっても、それは使わず、消しもしない |
| 設定トークンが漏れる | 画面とログに出さない。秘密の値のファイルは持ち主だけが読めるようにし、公開のあとすぐ消す。ブラウザにはアドレスの `#` より後ろで渡す |
| 手で公開した Worker や、ほかの用途の同じ名前の Worker を上書きする | 同じ名前の Worker があれば止まる（AC-15-7） |
| アプリに入れた Node や wrangler を差し替えられる | アプリごと署名を確かめて更新する（AC-14-14）。アプリのフォルダーを書き換えられる PC では、もともと守れない |
| 違うサーバーにつながせる | 入れられるのは workers.dev のアドレスだけ。`/api/health` が kakitome の応答を返すかを確かめる。パスキーは RP ID に結び付くので、偽のサーバーでは持ち主のパスキーが使えない |

### Worker の更新

- アプリの新しい版で API が変わったときは、Worker も同じ版にする必要がある。アプリは `/api/health` が返す版を見て、合わなければ「サーバーを更新する」を出す
- 更新も公開と同じ手順で、ログインからやり直す。段階 4 は、前に自分が公開した Worker なので止まらない。設定トークンは入れ直さない（`--secrets-file` を渡さないと、前の秘密の値が残る）
- 手で公開したサーバーにつないでいる人には、「`pnpm run deploy` で更新する」と出す

### テストの方針

| 種類 | 道具 | 対象 |
|---|---|---|
| Rust | cargo test | 手順の順番と飛ばし方、止まったときの後片付け、アドレスの形の確認。wrangler は、決まった出力を返す偽のスクリプトに差し替える |
| 画面 | Vitest | 最初の画面、段階の表示、止まったときの案内、QR コード、つなぐ先の変更 |
| Worker | Vitest + @cloudflare/vitest-pool-workers | `RP_ID` が空のときの 503、`/api/health` の版 |
| 手 | 新しく作った Cloudflare のアカウント | 公開から最初の登録、スマホで QR コードを読んでログイン |
