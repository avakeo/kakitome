import { describe, expect, it } from "vitest";
import { messageFor } from "./messages";

describe("エラーの文言（T-62）", () => {
  it("AC-2-4 テキストが上限を超えたときは、上限の大きさを出す", () => {
    expect(messageFor({ status: 413, type: "text-too-large", limitBytes: 1024 * 1024 })).toBe(
      "テキストが上限（1 MB）を超えています",
    );
  });

  it("つながらなかったときと、ほかのエラー", () => {
    expect(messageFor({ status: 0, type: "network" })).toBe(
      "送れませんでした。つながってから、もう一度試してください",
    );
    expect(messageFor({ status: 500, title: "x" })).toBe("うまくいきませんでした（500）");
  });
});
