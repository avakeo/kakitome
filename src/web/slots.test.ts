import { describe, expect, it } from "vitest";
import { loadSlot, SLOT_COLORS, SLOT_COUNT, saveSlot } from "./slots";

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

describe("スロット（T-60）", () => {
  it("AC-1-1 スロットは 7 個で、色はそれぞれ違う", () => {
    expect(SLOT_COUNT).toBe(7);
    expect(new Set(SLOT_COLORS).size).toBe(7);
  });

  it("AC-1-4 最後に開いたスロットを覚え、開き直したときに読む", () => {
    const storage = memoryStorage();
    expect(loadSlot(storage)).toBe(0);
    saveSlot(storage, 4);
    expect(loadSlot(storage)).toBe(4);
  });

  it("覚えた値がおかしいときや、読めないときは最初のスロットにする", () => {
    const storage = memoryStorage();
    for (const bad of ["9", "-1", "x", "1.5"]) {
      storage.setItem("kakitome.slot", bad);
      expect(loadSlot(storage), bad).toBe(0);
    }
    const broken = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error("使えない");
      },
    };
    expect(loadSlot(broken)).toBe(0);
  });
});
