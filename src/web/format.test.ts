import { describe, expect, it } from "vitest";
import { formatBytes } from "./format";

describe("大きさの表示", () => {
  it("1024 単位で、MB か KB で出す", () => {
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15 MB");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
    expect(formatBytes(500)).toBe("500 B");
  });
});
