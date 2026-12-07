import { describe, expect, it } from "vitest";
import { expiresAt, isExpired, remainingLabel, resolveLifetime } from "./lifetime";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);

describe("寿命の選び方（AC-6-1）", () => {
  it("AC-6-1 寿命を選んだときは、選んだ寿命になる", () => {
    expect(resolveLifetime("10m", "24h")).toBe("10m");
    expect(resolveLifetime("once", "1h")).toBe("once");
  });

  it("AC-6-1 寿命を選ばなかったときは、設定の既定の寿命になる", () => {
    expect(resolveLifetime(undefined, "1h")).toBe("1h");
  });
});

describe("消える時刻（AC-6-2、AC-6-3、AC-6-4）", () => {
  it("AC-6-2 最後に追加または書き換えた時刻から、寿命の時間だけ後に消える", () => {
    expect(expiresAt("10m", T0)).toBe(T0 + 10 * MINUTE);
    expect(expiresAt("1h", T0)).toBe(T0 + HOUR);
    expect(expiresAt("24h", T0)).toBe(T0 + 24 * HOUR);
  });

  it("AC-6-3 書き換えたときは、書き換えた時刻から寿命の長さに戻る", () => {
    const editedAt = T0 + 5 * HOUR;
    expect(expiresAt("24h", editedAt)).toBe(editedAt + 24 * HOUR);
  });

  it("AC-6-4 1 回コピーしたら消える項目も、コピーしないままなら 24 時間で消える", () => {
    expect(expiresAt("once", T0)).toBe(T0 + 24 * HOUR);
  });
});

describe("もう消えているか（AC-6-2）", () => {
  const end = T0 + HOUR;

  it("AC-6-2 寿命の 1 ミリ秒前は、まだ消えていない", () => {
    expect(isExpired(end, end - 1)).toBe(false);
  });

  it("AC-6-2 寿命ちょうどの時刻で、消えた扱いになる", () => {
    expect(isExpired(end, end)).toBe(true);
  });
});

describe("残り時間の表示（AC-6-5）", () => {
  it("AC-6-5 1 時間以上残っていれば、時間で切り捨てて出す", () => {
    expect(remainingLabel({ lifetime: "24h", expiresAt: T0 + 3 * HOUR + 59 * MINUTE }, T0)).toBe(
      "あと 3 時間",
    );
    expect(remainingLabel({ lifetime: "1h", expiresAt: T0 + HOUR }, T0)).toBe("あと 1 時間");
  });

  it("AC-6-5 1 時間未満なら、分で切り捨てて出す", () => {
    expect(remainingLabel({ lifetime: "1h", expiresAt: T0 + 59 * MINUTE + 59_999 }, T0)).toBe(
      "あと 59 分",
    );
    expect(remainingLabel({ lifetime: "10m", expiresAt: T0 + MINUTE }, T0)).toBe("あと 1 分");
  });

  it("AC-6-5 1 分未満なら、まもなく消えると出す", () => {
    expect(remainingLabel({ lifetime: "10m", expiresAt: T0 + 59_999 }, T0)).toBe("まもなく消える");
  });

  it("AC-6-5 1 回コピーしたら消える項目は、コピーで消えると出す", () => {
    expect(remainingLabel({ lifetime: "once", expiresAt: T0 + 24 * HOUR }, T0)).toBe(
      "コピーで消える",
    );
  });
});
