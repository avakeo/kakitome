import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { fakeSync } from "./test/fake-sync";
import { textItem } from "./test/items";

describe("App（T-60）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("アプリの名前を見出しに表示する", () => {
    render(<App sync={fakeSync().sync} />);
    expect(screen.getByRole("heading", { name: "kakitome" })).toBeTruthy();
  });

  it("AC-1-4 アプリを開き直したとき、その端末で最後に開いていたスロットが表示される", () => {
    render(<App sync={fakeSync().sync} />);
    fireEvent.click(screen.getByRole("button", { name: "スロット 4" }));
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    cleanup();

    render(<App sync={fakeSync().sync} />);
    expect(screen.getByRole("button", { name: "スロット 4" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("App と同期（T-61）", () => {
  // happy-dom の既定は visible ではないので、表示中の状態から始める
  beforeEach(() => {
    localStorage.clear();
    setVisibility("visible");
  });
  afterEach(() => {
    setVisibility("visible");
  });

  it("AC-7-1 開いたとき、サーバーの項目を表示する", async () => {
    const { sync } = fakeSync({ seq: 1, items: [textItem({ body: "サーバーの項目" })] });
    render(<App sync={sync} />);
    expect(await screen.findByText("サーバーの項目")).toBeTruthy();
  });

  it("AC-7-5 AC-9-3 つながっていないあいだは「つながっていません」と出し、つながったら消す", async () => {
    const { sync, sockets } = fakeSync();
    render(<App sync={sync} />);
    expect(await screen.findByText("つながっていません")).toBeTruthy();

    await waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]?.open();
    await waitFor(() => expect(screen.queryByText("つながっていません")).toBeNull());
  });

  it("AC-7-3 AC-7-4 裏に回したら同期を止め、戻ったら再開する", async () => {
    const { sync } = fakeSync();
    const hide = vi.spyOn(sync, "hide");
    const show = vi.spyOn(sync, "show");
    render(<App sync={sync} />);
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));

    setVisibility("hidden");
    expect(hide).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    expect(show).toHaveBeenCalledTimes(2);
  });
});
