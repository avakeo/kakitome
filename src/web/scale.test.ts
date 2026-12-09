import { afterEach, describe, expect, it } from "vitest";
import { applyScale, applyStoredScale, DEFAULT_SCALE, loadScale, saveScale } from "./scale";

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.fontSize = "";
});

describe("文字と画面の大きさ（T-85）", () => {
  it("AC-12-7 保存がないときは 100% として扱う", () => {
    expect(loadScale(localStorage)).toBe(DEFAULT_SCALE);
  });

  it("AC-12-7 80%〜150% を 10% 刻みで読む", () => {
    for (const value of [80, 90, 100, 110, 120, 130, 140, 150]) {
      localStorage.setItem("kakitome.scale", String(value));
      expect(loadScale(localStorage)).toBe(value);
    }
  });

  it("AC-12-7 範囲の外、10% 刻みでない、おかしい値は 100% として扱う", () => {
    for (const value of ["70", "160", "125", "abc", "", "NaN", "Infinity"]) {
      localStorage.setItem("kakitome.scale", value);
      expect(loadScale(localStorage)).toBe(DEFAULT_SCALE);
    }
  });

  it("AC-12-7 読めない保存先でも 100% として扱う", () => {
    const broken = {
      getItem: () => {
        throw new Error("読めない");
      },
    } as unknown as Storage;
    expect(loadScale(broken)).toBe(DEFAULT_SCALE);
  });

  it("AC-12-7 選んだ値をその端末に保存する", () => {
    saveScale(localStorage, 120);
    expect(localStorage.getItem("kakitome.scale")).toBe("120");
  });

  it("AC-12-7 :root の font-size に、選んだ値をパーセントで当てる", () => {
    applyScale(document.documentElement, 130);
    expect(document.documentElement.style.fontSize).toBe("130%");
  });

  it("AC-12-7 開いたときに、保存した値を最初の描画の前に当てる", () => {
    localStorage.setItem("kakitome.scale", "140");
    expect(applyStoredScale(localStorage, document.documentElement)).toBe(140);
    expect(document.documentElement.style.fontSize).toBe("140%");
  });
});
