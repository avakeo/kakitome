import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { type AddResult, Composer } from "./Composer";

function setUp(onAdd = vi.fn(async (): Promise<AddResult> => ({ ok: true })), disabled = false) {
  render(<Composer onAdd={onAdd} disabled={disabled} />);
  const input = screen.getByRole("textbox", { name: "書き留める" }) as HTMLTextAreaElement;
  const button = screen.getByRole("button", { name: "追加" }) as HTMLButtonElement;
  return { onAdd, input, button };
}

describe("テキストの追加（T-62）", () => {
  it("AC-2-1 文字を書いて追加ボタンを押すと、その文字で追加し、入力欄を空にする", async () => {
    const { onAdd, input, button } = setUp();
    fireEvent.input(input, { target: { value: "メモ" } });
    fireEvent.click(button);
    await waitFor(() => expect(input.value).toBe(""));
    expect(onAdd).toHaveBeenCalledWith("メモ", undefined);
  });

  it("AC-2-2 Enter は追加ボタンと同じ。Shift+Enter では追加しない（改行になる）", async () => {
    const { onAdd, input } = setUp();
    fireEvent.input(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  });

  it("AC-2-2 Ctrl+Enter と Cmd+Enter も追加ボタンと同じ", async () => {
    const { onAdd, input } = setUp();
    fireEvent.input(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    fireEvent.input(input, { target: { value: "b" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
  });

  it("AC-2-2 日本語の変換を確定するための Enter では追加しない", () => {
    const { onAdd, input } = setUp();
    fireEvent.input(input, { target: { value: "にほんご" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    // Safari は変換の確定を keyCode 229 で知らせる
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("AC-12-6 「Enter で改行」にしたときは、Enter では追加せず、Ctrl+Enter と Cmd+Enter で追加する", async () => {
    const onAdd = vi.fn(async (): Promise<AddResult> => ({ ok: true }));
    render(<Composer onAdd={onAdd} disabled={false} enterMode="newline" />);
    const input = screen.getByRole("textbox", { name: "書き留める" });
    fireEvent.input(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  });

  it("AC-2-3 入力欄が空、または空白と改行だけのとき、追加ボタンを押せない", () => {
    const { onAdd, input, button } = setUp();
    expect(button.disabled).toBe(true);
    fireEvent.input(input, { target: { value: " \n\t " } });
    expect(button.disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("AC-2-5 改行と空白は、そのまま送る", async () => {
    const { onAdd, input, button } = setUp();
    fireEvent.input(input, { target: { value: "  1 行目\n\n  3 行目  " } });
    fireEvent.click(button);
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith("  1 行目\n\n  3 行目  ", undefined));
  });

  it("AC-6-1 寿命を選べ、選ばなければ既定の寿命（指定なし）で送る", async () => {
    const { onAdd, input, button } = setUp();
    const select = screen.getByRole("combobox", { name: "寿命" }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "既定の寿命",
      "10 分",
      "1 時間",
      "1 日",
      "3 日",
      "1 週間",
      "1 か月",
      "無期限",
      "1 回コピーで消える",
    ]);

    fireEvent.change(select, { target: { value: "10m" } });
    fireEvent.input(input, { target: { value: "a" } });
    fireEvent.click(button);
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith("a", "10m"));
  });

  it("AC-2-4 サーバーが断ったときは、理由を出し、入力欄は消さない", async () => {
    const onAdd = vi.fn(
      async (): Promise<AddResult> => ({
        ok: false,
        message: "テキストが上限（1 MB）を超えています",
      }),
    );
    const { input, button } = setUp(onAdd);
    fireEvent.input(input, { target: { value: "大きい" } });
    fireEvent.click(button);
    expect(await screen.findByText("テキストが上限（1 MB）を超えています")).toBeTruthy();
    expect(input.value).toBe("大きい");
  });

  it("AC-9-3 つながっていないときは、追加ボタンを押せない", () => {
    const { input, button } = setUp(undefined, true);
    fireEvent.input(input, { target: { value: "a" } });
    expect(button.disabled).toBe(true);
  });
});
