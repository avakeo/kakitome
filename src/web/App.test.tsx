import { render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("アプリの名前を見出しに表示する", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "kakitome" })).toBeTruthy();
  });
});
