import { describe, expect, it } from "vitest";
import { formatBytes, formatDateTime } from "./format";

describe("大きさの表示", () => {
  it("1024 単位で、MB か KB で出す", () => {
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15 MB");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
    expect(formatBytes(500)).toBe("500 B");
  });
});

describe("時刻の表示（T-73）", () => {
  it("端末の時刻で、年/月/日 時:分 にする", () => {
    const at = new Date(2026, 11, 8, 9, 5).getTime();
    expect(formatDateTime(at)).toBe("2026/12/08 09:05");
  });
});
