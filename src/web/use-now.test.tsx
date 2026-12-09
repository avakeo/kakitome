import { render, screen } from "@testing-library/preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNow } from "./use-now";

function Clock() {
  return <p>{useNow(1000)}</p>;
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("今の時刻（T-63）", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 });
    setVisibility("visible");
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("AC-6-5 表示中は、決まった間隔で時刻を進め、残り時間を出し直す", () => {
    render(<Clock />);
    expect(screen.getByText("10000")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("11000")).toBeTruthy();
  });

  it("AC-10-2 裏に回したらタイマーを止め、戻ったら時刻を合わせ直す", () => {
    render(<Clock />);
    act(() => setVisibility("hidden"));
    expect(vi.getTimerCount()).toBe(0);

    vi.setSystemTime(50_000);
    act(() => setVisibility("visible"));
    expect(screen.getByText("50000")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(1);
  });
});
