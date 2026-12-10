import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import styles from "../styles.css?raw";
import { NOW, textItem } from "../test/items";
import type { AddResult } from "./Composer";
import { ItemCard } from "./ItemCard";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const long = ["1", "2", "3", "4", "5", "6", "7"].map((n) => `${n} 行目`).join("\n");

function body(): HTMLElement {
  return screen.getByTestId("item-body");
}

describe("項目の表示（T-63）", () => {
  it("AC-2-7 5 行を超えるテキストは、最初の 5 行だけを出して折りたたみ、押すと開き、もう一度押すと閉じる", () => {
    render(<ItemCard item={textItem({ body: long })} now={NOW} />);
    expect(body().textContent).toBe(long.split("\n").slice(0, 5).join("\n"));

    fireEvent.click(screen.getByRole("button", { name: "全文を見る" }));
    expect(body().textContent).toBe(long);

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(body().textContent).toBe(long.split("\n").slice(0, 5).join("\n"));
  });

  it("AC-2-7 5 行以下なら、折りたたまない", () => {
    const five = long.split("\n").slice(0, 5).join("\n");
    render(<ItemCard item={textItem({ body: five })} now={NOW} />);
    expect(body().textContent).toBe(five);
    expect(screen.queryByRole("button", { name: "全文を見る" })).toBeNull();
  });

  it("AC-2-8 折りたたんでいても、コピーボタンは表示されている", () => {
    render(<ItemCard item={textItem({ body: long })} now={NOW} />);
    expect(screen.getByRole("button", { name: "コピー" })).toBeTruthy();
  });

  it("AC-6-5 各項目に、消えるまでの残り時間の目安を出す", () => {
    const cases: [Parameters<typeof textItem>[0], string][] = [
      [{ expiresAt: NOW + 3 * HOUR + 59 * MINUTE }, "あと 3 時間"],
      [{ expiresAt: NOW + 59 * MINUTE + 59 * 1000 }, "あと 59 分"],
      [{ expiresAt: NOW + 59 * 1000 }, "まもなく消える"],
      [{ lifetime: "once", expiresAt: NOW + 24 * HOUR }, "コピーで消える"],
    ];
    for (const [overrides, label] of cases) {
      const { unmount } = render(<ItemCard item={textItem(overrides)} now={NOW} />);
      expect(screen.getByText(label)).toBeTruthy();
      unmount();
    }
  });
});

describe("書き換えと削除（T-65）", () => {
  const ok = () => vi.fn(async (): Promise<AddResult> => ({ ok: true }));

  it("AC-5-1 編集ボタンで、その場で書き換えられ、保存すると新しい文字で送る", async () => {
    const onEdit = ok();
    render(<ItemCard item={textItem({ body: "前" })} now={NOW} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    const input = screen.getByRole("textbox", { name: "書き換える" }) as HTMLTextAreaElement;
    expect(input.value).toBe("前");

    fireEvent.input(input, { target: { value: "後" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ body: "前" }), "後"),
    );
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "書き換える" })).toBeNull());
  });

  it("AC-5-2 空にしたら保存できない。サーバーが断ったら理由を出し、書き換え中のままにする", async () => {
    const onEdit = vi.fn(
      async (): Promise<AddResult> => ({
        ok: false,
        message: "テキストが上限（1 KB）を超えています",
      }),
    );
    render(<ItemCard item={textItem({ body: "前" })} now={NOW} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    const input = screen.getByRole("textbox", { name: "書き換える" });
    const save = screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;

    fireEvent.input(input, { target: { value: "  \n " } });
    expect(save.disabled).toBe(true);

    fireEvent.input(input, { target: { value: "長い" } });
    fireEvent.click(save);
    expect(await screen.findByText("テキストが上限（1 KB）を超えています")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "書き換える" })).toBeTruthy();
  });

  it("書き換えをやめると、元の文字に戻る", () => {
    render(<ItemCard item={textItem({ body: "前" })} now={NOW} onEdit={ok()} />);
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    fireEvent.input(screen.getByRole("textbox", { name: "書き換える" }), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    expect(screen.getByTestId("item-body").textContent).toBe("前");
  });

  it("AC-5-3 画像の項目には、編集ボタンを出さない", () => {
    const image = textItem({ kind: "image", body: null, imageMime: "image/png", imageBytes: 10 });
    render(<ItemCard item={image} now={NOW} onEdit={ok()} />);
    expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
  });

  it("AC-5-4 削除ボタンは、確認なしで消す", () => {
    const onDelete = vi.fn();
    const item = textItem();
    render(<ItemCard item={item} now={NOW} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(onDelete).toHaveBeenCalledWith(item);
  });
});

describe("画像の項目（T-69）", () => {
  const image = textItem({
    id: "01JIMAGE0000000000000000AB",
    kind: "image",
    body: null,
    imageMime: "image/png",
    imageBytes: 10,
  });

  it("AC-10-3 一覧では縮小版を表示する", () => {
    render(<ItemCard item={image} now={NOW} />);
    const img = screen.getByRole("img", { name: "画像" }) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/images/01JIMAGE0000000000000000AB?v=thumb");
  });

  it("AC-14-4 デスクトップでは、Bearer で取った画像を blob: の URL で表示する", async () => {
    const imageSrc = vi.fn(async () => "blob:kakitome");
    render(<ItemCard item={image} now={NOW} imageSrc={imageSrc} />);

    const img = screen.getByRole("img", { name: "画像" }) as HTMLImageElement;
    await waitFor(() => expect(img.getAttribute("src")).toBe("blob:kakitome"));
    expect(imageSrc).toHaveBeenCalledWith("01JIMAGE0000000000000000AB", "thumb");
  });

  it("AC-3-7 画像は画面の幅に収まる大きさで表示する（item-image の class）", () => {
    render(<ItemCard item={image} now={NOW} />);
    expect(screen.getByRole("img", { name: "画像" }).classList.contains("item-image")).toBe(true);
    expect(styles).toMatch(/\.item-image\s*\{[^}]*max-width:\s*100%/);
  });
});

describe("画像のコピーと保存（T-70）", () => {
  const image = textItem({
    id: "01JIMAGE0000000000000000AB",
    kind: "image",
    body: null,
    imageMime: "image/jpeg",
    imageBytes: 10,
  });

  it("AC-4-3 画像のコピーに対応していないときは、コピーボタンの代わりに保存ボタンを出す", () => {
    const onSave = vi.fn();
    render(<ItemCard item={image} now={NOW} canCopyImage={false} onSave={onSave} />);
    expect(screen.queryByRole("button", { name: "コピー" })).toBeNull();
    const link = screen.getByRole("link", { name: "保存" }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/images/01JIMAGE0000000000000000AB?v=original");
    expect(link.getAttribute("download")).toBe("kakitome-01JIMAGE0000000000000000AB.jpg");
    fireEvent.click(link);
    expect(onSave).toHaveBeenCalledWith(image);
  });

  it("AC-4-2 画像のコピーに対応しているときは、コピーボタンを出す", () => {
    render(<ItemCard item={image} now={NOW} canCopyImage={true} />);
    expect(screen.getByRole("button", { name: "コピー" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "保存" })).toBeNull();
  });

  it("テキストの項目は、画像のコピーに対応していなくてもコピーボタンを出す", () => {
    render(<ItemCard item={textItem()} now={NOW} canCopyImage={false} />);
    expect(screen.getByRole("button", { name: "コピー" })).toBeTruthy();
  });
});

describe("Markdown 表示（T-71、T-84）", () => {
  const loader = () =>
    vi.fn(async () => ({ renderMarkdown: (text: string) => `<strong>${text}</strong>` }));

  it("AC-11-2 テキストは最初から Markdown で表示し、元の文字に切り替えるボタンは置かない", async () => {
    render(<ItemCard item={textItem({ body: "**太字**" })} now={NOW} loadMarkdown={loader()} />);
    expect(await screen.findByTestId("item-markdown")).toBeTruthy();
    expect(screen.getByTestId("item-markdown").querySelector("strong")).toBeTruthy();
    expect(screen.queryByTestId("item-body")).toBeNull();
    expect(screen.queryByRole("button", { name: "元の文字で表示" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Markdown で表示" })).toBeNull();
  });

  it("AC-11-2 部品を読み込むまでは、元の文字で表示する", () => {
    const pending = vi.fn(() => new Promise<never>(() => {}));
    render(<ItemCard item={textItem({ body: "**太字**" })} now={NOW} loadMarkdown={pending} />);
    expect(screen.getByTestId("item-body").textContent).toBe("**太字**");
  });

  it("AC-11-2 Markdown 表示でも、5 行を超えたら折りたたみ、押すと全文を出す", async () => {
    render(<ItemCard item={textItem({ body: long })} now={NOW} loadMarkdown={loader()} />);
    const markdown = await screen.findByTestId("item-markdown");
    expect(markdown.textContent).toBe(long.split("\n").slice(0, 5).join("\n"));
    fireEvent.click(screen.getByRole("button", { name: "全文を見る" }));
    expect(screen.getByTestId("item-markdown").textContent).toBe(long);
  });

  it("AC-10-4 Markdown の部品は、テキストの項目を表示するときに読み込み、画像の項目では読み込まない", async () => {
    const forText = loader();
    render(<ItemCard item={textItem({ body: "# 見出し" })} now={NOW} loadMarkdown={forText} />);
    await waitFor(() => expect(forText).toHaveBeenCalledTimes(1));

    const forImage = loader();
    const image = textItem({ kind: "image", body: null, imageMime: "image/png", imageBytes: 10 });
    render(<ItemCard item={image} now={NOW} loadMarkdown={forImage} />);
    expect(forImage).not.toHaveBeenCalled();
  });

  it("AC-11-3 Markdown 表示でも、コピーボタンは元の文字をコピーする", async () => {
    const onCopy = vi.fn();
    const item = textItem({ body: "**太字**" });
    render(<ItemCard item={item} now={NOW} loadMarkdown={loader()} onCopy={onCopy} />);
    await screen.findByTestId("item-markdown");
    fireEvent.click(screen.getByRole("button", { name: "コピー" }));
    expect(onCopy).toHaveBeenCalledWith(item);
  });
});

describe("残り時間の円グラフ（T-84）", () => {
  it("AC-6-7 残り時間の横に、寿命の残りの割合を円グラフで出す", () => {
    const item = textItem({
      lifetime: "1h",
      updatedAt: NOW - 15 * MINUTE,
      expiresAt: NOW + 45 * MINUTE,
    });
    render(<ItemCard item={item} now={NOW} />);
    const pie = screen.getByTestId("remaining-pie");
    expect(pie.style.getPropertyValue("--remaining")).toBe("0.75");
    expect(pie.closest(".item-footer")?.textContent).toContain("あと 45 分");
  });

  it("AC-6-7 無期限と 1 回コピーで消える項目には、円グラフを出さない", () => {
    for (const lifetime of ["forever", "once"] as const) {
      const { unmount } = render(<ItemCard item={textItem({ lifetime })} now={NOW} />);
      expect(screen.queryByTestId("remaining-pie")).toBeNull();
      unmount();
    }
  });
});

describe("カードを押してコピーする（T-75）", () => {
  const image = textItem({
    id: "01JIMAGE0000000000000000AB",
    kind: "image",
    body: null,
    imageMime: "image/png",
    imageBytes: 10,
  });

  it("AC-4-4 カードのボタン以外のところを押すと、コピーボタンと同じ動きになる", () => {
    const onCopy = vi.fn();
    const item = textItem({ body: "押してコピー" });
    render(<ItemCard item={item} now={NOW} onCopy={onCopy} />);
    fireEvent.click(screen.getByText("押してコピー"));
    expect(onCopy).toHaveBeenCalledWith(item);
  });

  it("AC-4-4 画像のカードは、押すと画像をコピーする。コピーに対応していなければ保存する", () => {
    const onCopy = vi.fn();
    const onSave = vi.fn();
    const { unmount } = render(<ItemCard item={image} now={NOW} onCopy={onCopy} />);
    fireEvent.click(screen.getByRole("img", { name: "画像" }));
    expect(onCopy).toHaveBeenCalledWith(image);
    unmount();

    render(
      <ItemCard item={image} now={NOW} canCopyImage={false} onCopy={onCopy} onSave={onSave} />,
    );
    fireEvent.click(screen.getByRole("img", { name: "画像" }));
    expect(onSave).toHaveBeenCalledWith(image);
  });

  it("AC-4-4 カードの中のボタンを押したときは、そのボタンの動きだけをする", () => {
    const onCopy = vi.fn();
    const onDelete = vi.fn();
    const item = textItem({ body: long });
    render(<ItemCard item={item} now={NOW} onCopy={onCopy} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "全文を見る" }));
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "コピー" }));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it("AC-4-4 Markdown 表示のリンクを押したときは、コピーしない", async () => {
    const onCopy = vi.fn();
    const loadMarkdown = vi.fn(async () => ({
      renderMarkdown: () => '<a href="https://example.com/">リンク</a>',
    }));
    render(
      <ItemCard
        item={textItem({ body: "[リンク](https://example.com/)" })}
        now={NOW}
        onCopy={onCopy}
        loadMarkdown={loadMarkdown}
      />,
    );
    const link = await screen.findByRole("link", { name: "リンク" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("AC-14-11 デスクトップでは、Markdown のリンクをシステムのブラウザで開く", async () => {
    const onCopy = vi.fn();
    const onOpenExternal = vi.fn();
    const loadMarkdown = vi.fn(async () => ({
      renderMarkdown: () => '<a href="https://example.com/">リンク</a>',
    }));
    render(
      <ItemCard
        item={textItem({ body: "[リンク](https://example.com/)" })}
        now={NOW}
        onCopy={onCopy}
        onOpenExternal={onOpenExternal}
        loadMarkdown={loadMarkdown}
      />,
    );
    const link = await screen.findByRole("link", { name: "リンク" });
    fireEvent.click(link);
    expect(onOpenExternal).toHaveBeenCalledWith("https://example.com/");
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("AC-4-4 カードの中の文字を選んでいるときは、コピーしない", () => {
    const onCopy = vi.fn();
    render(<ItemCard item={textItem({ body: "選ぶ文字" })} now={NOW} onCopy={onCopy} />);
    const text = screen.getByText("選ぶ文字");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.click(text);
    window.getSelection()?.removeAllRanges();
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("AC-4-4 書き換えている途中は、カードを押してもコピーしない", () => {
    const onCopy = vi.fn();
    render(
      <ItemCard
        item={textItem({ body: "前" })}
        now={NOW}
        onCopy={onCopy}
        onEdit={vi.fn(async (): Promise<AddResult> => ({ ok: true }))}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("textbox", { name: "書き換える" }));
    fireEvent.click(screen.getByRole("listitem"));
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("AC-4-4 カードは押せることが分かる見た目にする（item-copyable の class）", () => {
    render(<ItemCard item={textItem()} now={NOW} onCopy={vi.fn()} />);
    expect(screen.getByRole("listitem").classList.contains("item-copyable")).toBe(true);
    expect(styles).toMatch(/\.item-copyable\s*\{[^}]*cursor:\s*pointer/);
  });
});

describe("コピーと削除のボタンの置き場所（2026-12-09）", () => {
  const image = textItem({
    id: "01JIMAGE0000000000000000AB",
    kind: "image",
    body: null,
    imageMime: "image/png",
    imageBytes: 10,
  });

  it("コピーと削除は、カードの右上に重ねたアイコンのボタンにする", () => {
    render(<ItemCard item={textItem()} now={NOW} onCopy={vi.fn()} onDelete={vi.fn()} />);
    const actions = screen.getByRole("group", { name: "項目の操作" });
    for (const name of ["コピー", "削除"]) {
      const button = screen.getByRole("button", { name });
      expect(actions.contains(button)).toBe(true);
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
    // 下の行には残らない
    const footer = document.querySelector(".item-footer");
    expect(footer?.textContent).not.toMatch(/コピー|削除/);
    expect(styles).toMatch(/\.item\s*\{[^}]*position:\s*relative/);
    expect(styles).toMatch(/\.item-actions\s*\{[^}]*position:\s*absolute[^}]*top:[^}]*right:/);
  });

  it("編集も、右上のアイコンのボタンにする（コピー、編集、削除の順）", () => {
    render(
      <ItemCard
        item={textItem()}
        now={NOW}
        onCopy={vi.fn()}
        onEdit={vi.fn(async (): Promise<AddResult> => ({ ok: true }))}
        onDelete={vi.fn()}
      />,
    );
    const actions = screen.getByRole("group", { name: "項目の操作" });
    const names = [...actions.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["コピー", "編集", "削除"]);
    const edit = screen.getByRole("button", { name: "編集" });
    expect(edit.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelector(".item-footer")?.textContent).not.toMatch(/編集/);
  });

  it("AC-4-3 画像のコピーに対応していないときは、右上に保存のアイコンを出す", () => {
    render(<ItemCard item={image} now={NOW} canCopyImage={false} onSave={vi.fn()} />);
    const actions = screen.getByRole("group", { name: "項目の操作" });
    const link = screen.getByRole("link", { name: "保存" });
    expect(actions.contains(link)).toBe(true);
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
