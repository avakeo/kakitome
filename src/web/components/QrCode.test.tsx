import { render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { QrCode } from "./QrCode";

describe("スマホへのつなぎ込みの QR コード（T-106）", () => {
  it("AC-15-11 アドレスの QR コードと、アドレスの文字を出す", async () => {
    const load = vi.fn(async () => ({ size: 2, path: "M0 0h1v1h-1z" }));
    render(<QrCode url="https://kakitome.me.workers.dev/" load={load} />);
    const image = await screen.findByRole("img", {
      name: "https://kakitome.me.workers.dev/ を開く QR コード",
    });
    expect(image.getAttribute("viewBox")).toBe("-2 -2 6 6");
    expect(image.querySelector("path")?.getAttribute("d")).toBe("M0 0h1v1h-1z");
    expect(load).toHaveBeenCalledWith("https://kakitome.me.workers.dev/");
    expect(screen.getByText("https://kakitome.me.workers.dev/")).toBeTruthy();
    expect(screen.getByText(/スマホのカメラで読むと/)).toBeTruthy();
  });
});
