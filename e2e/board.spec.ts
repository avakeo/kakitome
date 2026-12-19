import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { VirtualAuthenticator } from "./authenticator.ts";
import { e2eSetupToken } from "./env.ts";

// 1 つのボードを、最初の登録から順に使う
test.describe.configure({ mode: "serial" });

/** AC-7-2 の「3 秒以内」。 */
const SYNC_MS = 3000;

/**
 * サーバーが切った WebSocket が、ブラウザで閉じたと分かるまで待つ時間。
 * ローカルの開発サーバー（miniflare）は、Worker と画面の間で WebSocket を中継していて、
 * Worker が切ってから中継が閉じるまでに 10〜20 秒かかる。Worker がすぐ切ることは
 * src/server/ws-notify.test.ts で確かめ、本番での速さは T-81 で手で確かめる。
 */
const DEV_PROXY_CLOSE_MS = 30_000;

/** 別の端末として見分けるための User-Agent（設定の画面では「Windows の Chrome」と出る）。 */
const OTHER_DEVICE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

let owner: BrowserContext;
let ownerPage: Page;
let ownerAuth: VirtualAuthenticator;

test.afterAll(async () => {
  await owner?.close();
});

/** メモの画面が出て、サーバーとつながるまで待つ。 */
async function waitForBoard(page: Page) {
  await expect(page.getByRole("textbox", { name: "書き留める" })).toBeVisible();
  await expect(page.getByText("つながっていません")).toHaveCount(0);
}

async function addText(page: Page, body: string) {
  await page.getByRole("textbox", { name: "書き留める" }).fill(body);
  await page.getByRole("button", { name: "追加", exact: true }).click();
}

const item = (page: Page, text: string) => page.locator("li.item", { hasText: text });

test("AC-8-10 最初の登録は設定トークンとパスキーで行い、回復コードが 10 個出る", async ({
  browser,
}) => {
  owner = await browser.newContext();
  ownerPage = await owner.newPage();
  ownerAuth = await VirtualAuthenticator.attach(ownerPage);
  await ownerPage.goto("/");

  await ownerPage.getByRole("button", { name: "最初の登録" }).click();
  await ownerPage.getByLabel("設定トークン").fill(e2eSetupToken());
  await ownerPage.getByRole("button", { name: "パスキーを登録" }).click();

  await expect(ownerPage.getByRole("list", { name: "回復コード" }).locator("li")).toHaveCount(10);
  expect(await ownerAuth.credentials()).toHaveLength(1);
  await ownerPage.getByRole("button", { name: "書き留めました" }).click();
  await waitForBoard(ownerPage);
});

test("AC-7-2 2 つのタブで、追加・書き換え・削除が 3 秒以内にもう一方へ出る", async () => {
  const other = await owner.newPage();
  await other.goto("/");
  await waitForBoard(other);

  await addText(ownerPage, "タブ A で書いたメモ");
  await expect(item(other, "タブ A で書いたメモ")).toBeVisible({ timeout: SYNC_MS });

  await item(ownerPage, "タブ A で書いたメモ").getByRole("button", { name: "編集" }).click();
  await ownerPage.getByRole("textbox", { name: "書き換える" }).fill("タブ A で書き換えたメモ");
  await ownerPage.getByRole("button", { name: "保存", exact: true }).click();
  await expect(item(other, "タブ A で書き換えたメモ")).toBeVisible({ timeout: SYNC_MS });

  await item(ownerPage, "タブ A で書き換えたメモ").getByRole("button", { name: "削除" }).click();
  await expect(item(other, "タブ A で書き換えたメモ")).toHaveCount(0, { timeout: SYNC_MS });

  await other.close();
});

test("AC-8-1 ログインしていない状態で開くと、ログイン画面だけが出て、項目は 1 つも出ない", async ({
  browser,
}) => {
  await addText(ownerPage, "ログインした人だけが見られるメモ");
  await expect(item(ownerPage, "ログインした人だけが見られるメモ")).toBeVisible();

  const stranger = await browser.newContext();
  const page = await stranger.newPage();
  await page.goto("/");

  await expect(page.getByRole("button", { name: "パスキーでログイン" })).toBeVisible();
  await expect(page.locator("li.item")).toHaveCount(0);
  await expect(page.getByText("ログインした人だけが見られるメモ")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "書き留める" })).toHaveCount(0);
  // 画面を通さずに API を呼んでも、中身は返らない
  expect((await stranger.request.get("/api/changes?since=0")).status()).toBe(401);

  await stranger.close();
});

let device: BrowserContext;
let devicePage: Page;

test("AC-8-5 別の端末でも、パスワードを使わずにパスキーだけでログインできる", async ({
  browser,
}) => {
  device = await browser.newContext({ userAgent: OTHER_DEVICE_UA });
  devicePage = await device.newPage();
  const deviceAuth = await VirtualAuthenticator.attach(devicePage);
  // パスワードマネージャーが同じパスキーを同期した状態にする
  for (const credential of await ownerAuth.credentials()) {
    await deviceAuth.addCredential(credential);
  }
  await devicePage.goto("/");

  await expect(devicePage.getByRole("button", { name: "パスキーでログイン" })).toBeVisible();
  await expect(devicePage.locator('input[type="password"]')).toHaveCount(0);
  await devicePage.getByRole("button", { name: "パスキーでログイン" }).click();

  await waitForBoard(devicePage);
  await expect(item(devicePage, "ログインした人だけが見られるメモ")).toBeVisible();
});

test("AC-13-2 ほかの端末のセッションを無効にすると、その端末の WebSocket はすぐ切れ、次のリクエストから 401 になる", async () => {
  test.setTimeout(DEV_PROXY_CLOSE_MS + 30_000);
  let closed = false;
  devicePage.on("websocket", (ws) =>
    ws.on("close", () => {
      closed = true;
    }),
  );
  // 今つながっている WebSocket を、上の待ち受けで拾えるように開き直す
  await devicePage.reload();
  await waitForBoard(devicePage);

  await ownerPage.getByRole("button", { name: "設定" }).click();
  await ownerPage.getByRole("button", { name: "Windows の Chrome を無効にする" }).click();
  await expect(
    ownerPage.getByRole("button", { name: "Windows の Chrome を無効にする" }),
  ).toHaveCount(0);

  await expect.poll(() => closed, { timeout: DEV_PROXY_CLOSE_MS }).toBe(true);
  expect((await device.request.get("/api/changes?since=0")).status()).toBe(401);
  // つなぎ直しが断られたら、その端末はログイン画面に戻る
  await expect(devicePage.getByRole("button", { name: "パスキーでログイン" })).toBeVisible({
    timeout: SYNC_MS,
  });

  await device.close();
});

test("AC-16-9 AC-16-11 設定の画面で作った鍵で送ると、決めたスロットに出る。無効にすると 401 になる", async ({
  playwright,
}) => {
  // 設定の画面を開き直す
  await ownerPage.goto("/");
  await waitForBoard(ownerPage);
  await ownerPage.getByRole("button", { name: "設定" }).click();
  await ownerPage.getByLabel("鍵の名前").fill("iPhone");
  await ownerPage.getByLabel("鍵の送る先").selectOption("2");
  await ownerPage.getByRole("button", { name: "鍵を作る" }).click();
  const key = (await ownerPage.locator("code.send-key").textContent()) ?? "";
  expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await ownerPage.getByRole("button", { name: "鍵を保存しました" }).click();
  await expect(ownerPage.getByText(key)).toHaveCount(0);

  // 「ショートカット」と同じく、Cookie を持たないところから送る
  const shortcut = await playwright.request.newContext({
    baseURL: new URL(ownerPage.url()).origin,
    extraHTTPHeaders: { authorization: `Bearer ${key}` },
  });
  const sent = await shortcut.post("/api/send", { data: { text: "iPhone から送ったメモ" } });
  expect(sent.status()).toBe(201);

  await ownerPage.getByRole("button", { name: "閉じる" }).click();
  await ownerPage.getByRole("button", { name: /スロット 3/ }).click();
  await expect(item(ownerPage, "iPhone から送ったメモ")).toBeVisible({ timeout: SYNC_MS });

  await ownerPage.getByRole("button", { name: "設定" }).click();
  await ownerPage.getByRole("button", { name: "iPhone の鍵を無効にする" }).click();
  await expect(ownerPage.getByRole("button", { name: "iPhone の鍵を無効にする" })).toHaveCount(0);
  expect((await shortcut.post("/api/send", { data: { text: "もう送れない" } })).status()).toBe(401);
  await shortcut.dispose();
});
