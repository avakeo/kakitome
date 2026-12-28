import { render } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import type { Sync } from "./sync";
import { useSync, type Visibility } from "./use-sync";

/** 窓の表示を、テストから切り替えられるようにしたもの。 */
function fakeVisibility(initial: boolean) {
  let listener: ((visible: boolean) => void) | null = null;
  const visibility: Visibility = {
    isVisible: () => initial,
    subscribe(next) {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return {
    visibility,
    emit(visible: boolean) {
      listener?.(visible);
    },
    hasListener: () => listener !== null,
  };
}

function fakeSync() {
  const calls: string[] = [];
  let listener: (() => void) | null = null;
  const sync = {
    state: { items: [], seq: 0, connected: false },
    subscribe(next: () => void) {
      listener = next;
      return () => {
        listener = null;
      };
    },
    start: async () => {
      calls.push("start");
    },
    show: async () => {
      calls.push("show");
    },
    hide: () => {
      calls.push("hide");
    },
  };
  return {
    sync: sync as unknown as Sync,
    calls,
    hasListener: () => listener !== null,
  };
}

function Harness({ sync, visibility }: { sync: Sync; visibility: Visibility }) {
  useSync(sync, visibility);
  return null;
}

describe("窓の表示と接続（T-95）", () => {
  it("AC-14-6 窓が開いていたら、開いたときに最新を取りに行く", async () => {
    const { sync, calls } = fakeSync();
    const { visibility } = fakeVisibility(true);
    render(<Harness sync={sync} visibility={visibility} />);
    await vi.waitFor(() => expect(calls).toEqual(["start"]));
  });

  it("AC-14-6 窓を開いたら同期を始め、閉じたら止め、もう一度開いたら始める", async () => {
    const { sync, calls } = fakeSync();
    const { visibility, emit } = fakeVisibility(true);
    render(<Harness sync={sync} visibility={visibility} />);
    await vi.waitFor(() => expect(calls).toEqual(["start"]));

    emit(false);
    await vi.waitFor(() => expect(calls).toEqual(["start", "hide"]));

    emit(true);
    await vi.waitFor(() => expect(calls).toEqual(["start", "hide", "show"]));
  });

  it("AC-14-13 窓を閉じたまま起動したら、サーバーと通信しない", async () => {
    const { sync, calls } = fakeSync();
    const { visibility, emit } = fakeVisibility(false);
    render(<Harness sync={sync} visibility={visibility} />);

    // 閉じているあいだは、start も show も呼ばない
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([]);

    emit(true);
    await vi.waitFor(() => expect(calls).toEqual(["show"]));
  });

  it("AC-14-13 画面を閉じたら、購読もやめる", async () => {
    const { sync, calls } = fakeSync();
    const { visibility, hasListener } = fakeVisibility(true);
    const view = render(<Harness sync={sync} visibility={visibility} />);
    expect(hasListener()).toBe(true);

    view.unmount();
    await vi.waitFor(() => expect(hasListener()).toBe(false));
    expect(calls).toContain("hide");
  });
});
