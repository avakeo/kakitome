import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ItemView } from "../domain/changes";
import { pngWithMetadata } from "../domain/test/images";
import { App } from "./App";
import type { Api } from "./api";
import { fakeAccount } from "./test/fake-account";
import { fakeApi } from "./test/fake-api";
import { fakeImageDeps } from "./test/fake-image-deps";
import { fakeSync } from "./test/fake-sync";
import { textItem } from "./test/items";

describe("App（T-60）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("アプリの名前を見出しに表示する", () => {
    render(<App sync={fakeSync().sync} />);
    expect(screen.getByRole("heading", { name: "kakitome" })).toBeTruthy();
  });

  it("AC-1-4 アプリを開き直したとき、その端末で最後に開いていたスロットが表示される", () => {
    render(<App sync={fakeSync().sync} />);
    fireEvent.click(screen.getByRole("button", { name: "スロット 4" }));
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    cleanup();

    render(<App sync={fakeSync().sync} />);
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  const currentSlot = () =>
    screen
      .getAllByRole("button", { name: /^スロット / })
      .filter((dot) => dot.getAttribute("aria-pressed") === "true")
      .map((dot) => dot.getAttribute("aria-label"));

  it("AC-1-7 Ctrl+Tab で右隣、Ctrl+Shift+Tab で左隣のスロットに切り替わり、端では反対側に回る", () => {
    render(<App sync={fakeSync().sync} />);
    const input = screen.getByRole("textbox");
    fireEvent.input(input, { target: { value: "書きかけ" } });

    expect(fireEvent.keyDown(input, { key: "Tab", ctrlKey: true })).toBe(false);
    expect(currentSlot()).toEqual(["スロット 2"]);
    fireEvent.keyDown(input, { key: "Tab", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(input, { key: "Tab", ctrlKey: true, shiftKey: true });
    expect(currentSlot()).toEqual(["スロット 7"]);
    fireEvent.keyDown(input, { key: "Tab", ctrlKey: true });
    expect(currentSlot()).toEqual(["スロット 1"]);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("書きかけ");
  });

  it("AC-1-7 Shift+Tab で右隣のスロットに切り替わり、7 つ目の次は 1 つ目に戻る", () => {
    render(<App sync={fakeSync().sync} />);
    const input = screen.getByRole("textbox");
    expect(fireEvent.keyDown(input, { key: "Tab", shiftKey: true })).toBe(false);
    expect(currentSlot()).toEqual(["スロット 2"]);
    for (let i = 0; i < 6; i++) fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(currentSlot()).toEqual(["スロット 1"]);
  });

  it("AC-1-7 日本語の変換中の Shift+Tab では、スロットを切り替えない", () => {
    render(<App sync={fakeSync().sync} />);
    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true, isComposing: true });
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true, keyCode: 229 });
    expect(currentSlot()).toEqual(["スロット 1"]);
  });

  it("AC-1-7 Tab だけ、ほかの修飾キー、設定の画面では、スロットを切り替えない", () => {
    render(<App sync={fakeSync().sync} account={fakeAccount()} />);
    expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(true);
    fireEvent.keyDown(document.body, { key: "Tab", ctrlKey: true, altKey: true });
    fireEvent.keyDown(document.body, { key: "Tab", ctrlKey: true, metaKey: true });
    expect(currentSlot()).toEqual(["スロット 1"]);

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.keyDown(document.body, { key: "Tab", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: /戻る|閉じる/ }));
    expect(currentSlot()).toEqual(["スロット 1"]);
  });
});

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("App と同期（T-61）", () => {
  // happy-dom の既定は visible ではないので、表示中の状態から始める
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });
  afterEach(() => {
    setVisibility("visible");
  });

  it("AC-7-1 開いたとき、サーバーの項目を表示する", async () => {
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: "サーバーの項目" })] });
    render(<App sync={sync} />);
    expect(await screen.findByText("サーバーの項目")).toBeTruthy();
  });

  it("AC-7-5 AC-9-3 つながっていないあいだは「つながっていません」と出し、つながったら消す", async () => {
    const { sync, sockets } = fakeSync();
    render(<App sync={sync} />);
    expect(await screen.findByText("つながっていません")).toBeTruthy();

    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    await waitFor(() => expect(screen.queryByText("つながっていません")).toBeNull());
  });

  it("AC-7-3 AC-7-4 裏に回したら同期を止め、戻ったら再開する", async () => {
    const { sync } = fakeSync();
    const hide = vi.spyOn(sync, "hide");
    const show = vi.spyOn(sync, "show");
    render(<App sync={sync} />);
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));

    setVisibility("hidden");
    expect(hide).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    expect(show).toHaveBeenCalledTimes(2);
  });
});

describe("App でテキストを追加する（T-62）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  async function connected(items = [textItem({ id: "old", body: "前からある", slot: 2 })]) {
    const { sync, sockets } = fakeSync({ seq: 1, items });
    const api = fakeApi();
    render(<App sync={sync} api={api} />);
    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    fireEvent.click(screen.getByRole("button", { name: "スロット 3" }));
    return { api };
  }

  it("AC-2-1 追加した項目が、いま開いているスロットの一番上に出る", async () => {
    const { api } = await connected();
    fireEvent.input(screen.getByRole("textbox", { name: "書き留める" }), {
      target: { value: "新しいメモ" },
    });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "追加" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "追加" }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.getAllByRole("listitem")[0]?.textContent).toContain("新しいメモ");
    expect(api.addText).toHaveBeenCalledWith(expect.objectContaining({ slot: 2 }));
  });

  it("AC-2-6 HTML を書いて追加しても、HTML として動かず、文字としてそのまま出る", async () => {
    const html = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: html })] });
    const { container } = render(<App sync={sync} api={fakeApi()} />);
    expect(await screen.findByText(html)).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("AC-2-5 改行と空白は、表示のときもそのまま残る", async () => {
    const body = "  1 行目\n\n  3 行目  ";
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body })] });
    render(<App sync={sync} api={fakeApi()} />);
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getAllByRole("listitem")[0]?.textContent).toContain(body);
  });
});

describe("App でコピーする（T-64）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  function clipboard() {
    return { writeText: vi.fn(async (_text: string) => {}) };
  }

  it("AC-4-1 コピーボタンを押すと、その文字がクリップボードに入り、「コピーしました」と出る", async () => {
    const board = clipboard();
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: "写す" })] });
    render(<App sync={sync} api={fakeApi()} clipboard={board} />);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));

    expect(await screen.findByText("コピーしました")).toBeTruthy();
    expect(board.writeText).toHaveBeenCalledWith("写す");
  });

  it("AC-2-8 折りたたんでいても、全文をコピーする", async () => {
    const board = clipboard();
    const long = "1\n2\n3\n4\n5\n6\n7";
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: long })] });
    render(<App sync={sync} api={fakeApi()} clipboard={board} />);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    await waitFor(() => expect(board.writeText).toHaveBeenCalledWith(long));
  });

  it("AC-6-4 1 回コピーで消える項目は、コピーしたら消し、画面からも消える", async () => {
    const api = fakeApi();
    const item = textItem({ id: "once-1", body: "一度だけ", lifetime: "once" });
    const { sync } = fakeSync({ seq: 1, items: [item] });
    render(<App sync={sync} api={api} clipboard={clipboard()} />);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));

    await waitFor(() => expect(api.consumeItem).toHaveBeenCalledWith("once-1"));
    await waitFor(() => expect(screen.queryByText("一度だけ")).toBeNull());
  });

  it("AC-6-4 ほかの寿命の項目では、コピーしても消さない", async () => {
    const api = fakeApi();
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: "残る" })] });
    render(<App sync={sync} api={api} clipboard={clipboard()} />);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    await screen.findByText("コピーしました");
    expect(api.consumeItem).not.toHaveBeenCalled();
    expect(screen.getByText("残る")).toBeTruthy();
  });

  it("クリップボードに書けなかったときは、そう出して、1 回コピーの項目も消さない", async () => {
    const api = fakeApi();
    const board = { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) };
    const item = textItem({ body: "一度だけ", lifetime: "once" });
    const { sync } = fakeSync({ seq: 1, items: [item] });
    render(<App sync={sync} api={api} clipboard={board} />);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    expect(await screen.findByText("コピーできませんでした")).toBeTruthy();
    expect(api.consumeItem).not.toHaveBeenCalled();
  });
});

describe("App で書き換え・削除・元に戻す（T-65）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  /** つながった状態で App を出す。 */
  async function online(items: ItemView[]) {
    const { sync, sockets } = fakeSync({ seq: 1, items });
    const api = fakeApi();
    render(<App sync={sync} api={api} />);
    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    return { api };
  }

  it("AC-5-1 保存すると、内容が新しい文字に変わる", async () => {
    const { api } = await online([textItem({ id: "e1", body: "前" })]);
    fireEvent.click(await screen.findByRole("button", { name: "編集" }));
    fireEvent.input(screen.getByRole("textbox", { name: "書き換える" }), {
      target: { value: "後" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("後")).toBeTruthy();
    expect(api.updateText).toHaveBeenCalledWith("e1", "後");
  });

  it("AC-5-4 削除ボタンで確認なしで消え、「元に戻す」を押すと元に戻る", async () => {
    const { api } = await online([textItem({ id: "d1", body: "消す" })]);
    fireEvent.click(await screen.findByRole("button", { name: "削除" }));

    await waitFor(() => expect(screen.queryByText("消す")).toBeNull());
    expect(api.deleteItem).toHaveBeenCalledWith("d1");
    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    expect(await screen.findByText("戻った")).toBeTruthy();
    expect(api.restoreItem).toHaveBeenCalledWith("d1");
    expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();
  });

  it("AC-5-4 「元に戻す」は数秒で消える", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await online([textItem({ body: "消す" })]);
      fireEvent.click(await screen.findByRole("button", { name: "削除" }));
      expect(await screen.findByRole("button", { name: "元に戻す" })).toBeTruthy();
      await vi.advanceTimersByTimeAsync(8000);
      await waitFor(() => expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("App で画像を足す（T-69）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  const pngFile = () =>
    new File([new Uint8Array(pngWithMetadata())], "photo.png", { type: "image/png" });

  async function online(api: Api = fakeApi()) {
    const { sync, sockets } = fakeSync({ seq: 1 });
    render(<App sync={sync} api={api} imageDeps={fakeImageDeps()} />);
    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    return { api };
  }

  /** 送られた画像の項目が一覧に出るまで待つ。 */
  const imageShown = () => screen.findByRole("img", { name: "画像" });

  it("AC-3-1 画像を貼り付けると、画像の項目が追加される", async () => {
    const { api } = await online();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [pngFile()] } });
    document.dispatchEvent(event);
    expect(await imageShown()).toBeTruthy();
    expect(api.addImage).toHaveBeenCalledTimes(1);
  });

  it("AC-3-2 画像ファイルをドラッグ＆ドロップすると、画像の項目が追加される", async () => {
    await online();
    fireEvent.drop(screen.getByRole("main"), { dataTransfer: { files: [pngFile()] } });
    expect(await imageShown()).toBeTruthy();
  });

  it("AC-3-3 画像ボタンでファイルを選ぶと、画像の項目が追加される", async () => {
    await online();
    const input = screen.getByLabelText("画像を選ぶ") as HTMLInputElement;
    expect(input.accept).toBe("image/png,image/jpeg,image/gif,image/webp");
    fireEvent.change(input, { target: { files: [pngFile()] } });
    expect(await imageShown()).toBeTruthy();
  });

  it("AC-3-4 対応していない形式は追加せず、使える形式を表示する", async () => {
    const { api } = await online();
    const svg = new File(["<svg/>"], "x.png", { type: "image/png" });
    fireEvent.drop(screen.getByRole("main"), { dataTransfer: { files: [svg] } });
    expect(await screen.findByText("PNG・JPEG・GIF・WebP の画像だけを追加できます")).toBeTruthy();
    expect(api.addImage).not.toHaveBeenCalled();
  });

  it("AC-3-6 送信中は送信中と表示し、失敗したら「もう一度送る」で送り直せる", async () => {
    const base = fakeApi();
    let release: (() => void) | undefined;
    const addImage = vi
      .fn<Api["addImage"]>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ ok: false, problem: { status: 0, type: "network" } });
          }),
      )
      .mockImplementation(base.addImage);
    await online({ ...base, addImage });

    fireEvent.drop(screen.getByRole("main"), { dataTransfer: { files: [pngFile()] } });
    expect(await screen.findByText("送信中")).toBeTruthy();
    release?.();
    expect(await screen.findByText("送れませんでした")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "もう一度送る" }));
    expect(await imageShown()).toBeTruthy();
    expect(screen.queryByText("送れませんでした")).toBeNull();
    expect(addImage).toHaveBeenCalledTimes(2);
    expect(addImage.mock.calls[0]?.[0].id).toBe(addImage.mock.calls[1]?.[0].id);
  });
});

describe("App で画像をコピー・保存する（T-70）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  const image = (lifetime: ItemView["lifetime"] = "24h") =>
    textItem({
      id: "01JIMAGE0000000000000000AB",
      kind: "image",
      body: null,
      imageMime: "image/jpeg",
      imageBytes: 4,
      lifetime,
    });

  async function show(
    items: ItemView[],
    imageClipboard: { write: (png: Promise<Blob>) => Promise<void> } | null,
  ) {
    const api = fakeApi();
    const imageDeps = fakeImageDeps();
    const { sync, sockets } = fakeSync({ seq: 1, items });
    render(<App sync={sync} api={api} imageDeps={imageDeps} imageClipboard={imageClipboard} />);
    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    return { api, imageDeps };
  }

  it("AC-4-2 画像のコピーボタンで、元の画像を PNG にしてクリップボードに入れる", async () => {
    const written: Blob[] = [];
    const clip = { write: vi.fn(async (png: Promise<Blob>) => void written.push(await png)) };
    const { api, imageDeps } = await show([image()], clip);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    expect(await screen.findByText("コピーしました")).toBeTruthy();
    expect(api.getImage).toHaveBeenCalledWith("01JIMAGE0000000000000000AB", "original");
    expect(imageDeps.encode).toHaveBeenCalledWith(expect.anything(), "image/jpeg", {
      mime: "image/png",
    });
    expect(written[0]?.type).toBe("image/png");
  });

  it("AC-6-4 1 回コピーで消える画像は、コピーしたら消える", async () => {
    const clip = { write: vi.fn(async (png: Promise<Blob>) => void (await png)) };
    const { api } = await show([image("once")], clip);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "画像" })).toBeNull());
    expect(api.consumeItem).toHaveBeenCalledWith("01JIMAGE0000000000000000AB");
  });

  it("画像のコピーに失敗したら「コピーできませんでした」と出す", async () => {
    const clip = { write: vi.fn(async () => Promise.reject(new Error("denied"))) };
    await show([image()], clip);
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    expect(await screen.findByText("コピーできませんでした")).toBeTruthy();
  });

  it("AC-4-3 画像のコピーに対応していないブラウザでは、保存ボタンを出す", async () => {
    await show([image()], null);
    expect(await screen.findByRole("link", { name: "保存" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "コピー" })).toBeNull();
  });

  it("AC-4-3 1 回コピーで消える画像は、画像を取ってから保存し、そのあとで消す", async () => {
    const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    onTestFinished(() => {
      created.mockRestore();
      revoked.mockRestore();
    });
    const { api } = await show([image("once")], null);
    fireEvent.click(await screen.findByRole("link", { name: "保存" }));
    await waitFor(() => expect(api.consumeItem).toHaveBeenCalledWith("01JIMAGE0000000000000000AB"));
    const order = (fn: unknown) =>
      (fn as { mock: { invocationCallOrder: number[] } }).mock.invocationCallOrder[0] ?? 0;
    expect(order(api.getImage)).toBeLessThan(order(api.consumeItem));
  });
});

describe("App から設定の画面を開く（T-73）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  it("設定ボタンで設定の画面を開き、閉じるとメモに戻る", async () => {
    const { sync } = fakeSync({ seq: 1 });
    render(<App sync={sync} api={fakeApi()} account={fakeAccount()} />);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    expect(await screen.findByRole("heading", { name: "設定" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "書き留める" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(await screen.findByRole("textbox", { name: "書き留める" })).toBeTruthy();
  });
});

describe("App と Enter の動き（T-76）", () => {
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });

  it("AC-12-6 設定で「Enter で改行」にすると、その端末では Enter で追加しなくなり、開き直しても残る", async () => {
    const { sync, sockets } = fakeSync({ seq: 1 });
    const api = fakeApi();
    render(<App sync={sync} api={api} account={fakeAccount()} />);
    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.change(await screen.findByLabelText("Enter キー"), { target: { value: "newline" } });
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));

    const input = await screen.findByRole("textbox", { name: "書き留める" });
    fireEvent.input(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(api.addText).not.toHaveBeenCalled();
    expect(localStorage.getItem("kakitome.enter")).toBe("newline");
  });
});
