import { describe, expect, it } from "vitest";
import { matrixToPath, qrCode } from "./qr";

describe("QR コード（T-106）", () => {
  it("AC-15-11 黒いマスだけを、1 つのパスの四角にする", () => {
    expect(
      matrixToPath([
        [true, false],
        [false, true],
      ]),
    ).toBe("M0 0h1v1h-1zM1 1h1v1h-1z");
  });

  it("AC-15-11 アドレスから QR コードを作る。大きさは 21 以上の 4 刻み + 1", async () => {
    const qr = await qrCode("https://kakitome.me.workers.dev/");
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect((qr.size - 17) % 4).toBe(0);
    expect(qr.path.startsWith("M0 0h1v1h-1z")).toBe(true);
  });
});
