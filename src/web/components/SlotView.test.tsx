import { render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { NOW, textItem } from "../test/items";
import { SlotView } from "./SlotView";

describe("スロットの中身（T-60）", () => {
  it("AC-1-2 そのスロットの項目だけを、新しい順に表示する", () => {
    const items = [
      textItem({ id: "a", slot: 1, body: "古い", createdAt: NOW - 2000 }),
      textItem({ id: "b", slot: 1, body: "新しい", createdAt: NOW - 1000 }),
      textItem({ id: "c", slot: 2, body: "別のスロット", createdAt: NOW }),
    ];
    render(<SlotView slot={1} items={items} now={NOW} />);
    const shown = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("新しい");
    expect(shown[1]).toContain("古い");
  });

  it("AC-1-5 項目が 1 つもないスロットを開いたとき、「まだ何もありません」と表示される", () => {
    render(<SlotView slot={3} items={[textItem({ slot: 0 })]} now={NOW} />);
    expect(screen.getByText("まだ何もありません")).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("AC-6-5 手元の時計で寿命を過ぎた項目は隠す", () => {
    render(<SlotView slot={0} items={[textItem({ body: "過ぎた", expiresAt: NOW })]} now={NOW} />);
    expect(screen.queryByText("過ぎた")).toBeNull();
  });
});
