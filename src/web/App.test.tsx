import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";

describe("App（T-60）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("アプリの名前を見出しに表示する", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "kakitome" })).toBeTruthy();
  });

  it("AC-1-4 アプリを開き直したとき、その端末で最後に開いていたスロットが表示される", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "スロット 4" }));
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    cleanup();

    render(<App />);
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});
