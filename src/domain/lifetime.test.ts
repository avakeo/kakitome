import { describe, expect, it } from "vitest";
import {
  expiresAt,
  isExpired,
  LIFETIME_CHOICES,
  NEVER,
  remainingLabel,
  remainingRatio,
  resolveLifetime,
} from "./lifetime";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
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

  it("AC-6-2 3 日、1 週間、1 か月（30 日）の寿命", () => {
    expect(expiresAt("3d", T0)).toBe(T0 + 3 * DAY);
    expect(expiresAt("7d", T0)).toBe(T0 + 7 * DAY);
    expect(expiresAt("30d", T0)).toBe(T0 + 30 * DAY);
  });

  it("AC-6-2 無期限の項目は、いつまでも消えた扱いにならない", () => {
    expect(expiresAt("forever", T0)).toBe(NEVER);
    expect(isExpired(expiresAt("forever", T0), Date.UTC(9999, 0, 1))).toBe(false);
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
  it("AC-6-5 1 日以上残っていれば、日で切り捨てて出す", () => {
    expect(remainingLabel({ lifetime: "7d", expiresAt: T0 + 6 * DAY + 23 * HOUR }, T0)).toBe(
      "あと 6 日",
    );
    expect(remainingLabel({ lifetime: "24h", expiresAt: T0 + DAY }, T0)).toBe("あと 1 日");
  });

  it("AC-6-5 無期限の項目は、無期限と出す", () => {
    expect(remainingLabel({ lifetime: "forever", expiresAt: NEVER }, T0)).toBe("無期限");
  });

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

describe("寿命の選択肢（AC-6-1）", () => {
  it("AC-6-1 10 分から無期限まで、短い順に選べる。24 時間は「1 日」と出す", () => {
    expect(LIFETIME_CHOICES.map(([, label]) => label)).toEqual([
      "10 分",
      "1 時間",
      "1 日",
      "3 日",
      "1 週間",
      "1 か月",
      "無期限",
      "1 回コピーで消える",
    ]);
  });
});

describe("寿命の残りの割合（AC-6-7）", () => {
  it("AC-6-7 最後に追加または書き換えてからの時間で、寿命の残りの割合を出す", () => {
    const item = { lifetime: "1h" as const, updatedAt: T0, expiresAt: T0 + HOUR };
    expect(remainingRatio(item, T0)).toBe(1);
    expect(remainingRatio(item, T0 + 15 * MINUTE)).toBe(0.75);
    expect(remainingRatio(item, T0 + 2 * HOUR)).toBe(0);
  });

  it("AC-6-7 無期限と 1 回コピーで消える項目には、割合を出さない", () => {
    expect(remainingRatio({ lifetime: "forever", updatedAt: T0, expiresAt: NEVER }, T0)).toBeNull();
    expect(
      remainingRatio({ lifetime: "once", updatedAt: T0, expiresAt: T0 + 24 * HOUR }, T0),
    ).toBeNull();
  });
});
