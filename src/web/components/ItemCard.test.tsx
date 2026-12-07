import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { NOW, textItem } from "../test/items";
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
