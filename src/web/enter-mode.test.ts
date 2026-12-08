import { describe, expect, it } from "vitest";
import { loadEnterMode, saveEnterMode } from "./enter-mode";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("Enter の動き（T-76）", () => {
  it("AC-12-6 初期値は「Enter で追加」。選んだ値は端末のブラウザに残る", () => {
    const storage = memoryStorage();
    expect(loadEnterMode(storage)).toBe("submit");
    saveEnterMode(storage, "newline");
    expect(loadEnterMode(storage)).toBe("newline");
  });

  it("AC-12-6 読めない値や、保存できないときは初期値にする", () => {
    const storage = memoryStorage();
    storage.setItem("kakitome.enter", "おかしい値");
    expect(loadEnterMode(storage)).toBe("submit");
    const broken = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error("使えない");
      },
      setItem: () => {
        throw new Error("使えない");
      },
    } as Storage;
    expect(loadEnterMode(broken)).toBe("submit");
    expect(() => saveEnterMode(broken, "newline")).not.toThrow();
  });
});
