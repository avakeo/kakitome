import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { Dots } from "./Dots";

describe("ドット（T-60）", () => {
  it("AC-1-1 ドットが 7 個並び、それぞれ違う色で表示される", () => {
    render(<Dots current={0} onSelect={() => {}} />);
    const dots = screen.getAllByRole("button");
    expect(dots).toHaveLength(7);
    expect(new Set(dots.map((d) => d.style.backgroundColor)).size).toBe(7);
  });

  it("AC-1-3 いま開いているスロットのドットは、ほかのドットと見分けられる", () => {
    render(<Dots current={2} onSelect={() => {}} />);
    const dots = screen.getAllByRole("button");
    expect(dots.map((d) => d.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "true",
      "false",
      "false",
      "false",
      "false",
    ]);
    expect(dots[2]?.className).toContain("current");
    expect(dots[0]?.className).not.toContain("current");
  });

  it("AC-1-2 ドットを押すと、そのスロットを選ぶ", () => {
    const onSelect = vi.fn();
    render(<Dots current={0} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "スロット 5" }));
    expect(onSelect).toHaveBeenCalledWith(4);
  });
});

describe("ドットの塗り（T-83）", () => {
  it("AC-1-6 項目があるスロットは塗りつぶし、ないスロットは中が空いた丸にする", () => {
    const filled = [true, false, false, true, false, false, false];
    render(<Dots current={0} filled={filled} onSelect={() => {}} />);
    const dots = screen.getAllByRole("button");
    expect(dots.map((d) => !d.className.includes("empty"))).toEqual(filled);
  });

  it("AC-1-3 いま開いているスロットに項目がなくても、ほかのドットと見分けられる", () => {
    render(
      <Dots current={1} filled={[true, false, true, true, true, true, true]} onSelect={() => {}} />,
    );
    const dots = screen.getAllByRole("button");
    expect(dots[1]?.className).toContain("current");
    expect(dots[1]?.className).toContain("empty");
    expect(dots[1]?.getAttribute("aria-pressed")).toBe("true");
  });
});
