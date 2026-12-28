import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { AppUpdate, type AppUpdateBridge } from "./AppUpdate";

function bridge(version: string | null, install = vi.fn(async () => {})): AppUpdateBridge {
  return { check: vi.fn(async () => version), install };
}

describe("アプリの更新の知らせ（T-98）", () => {
  it("AC-14-14 新しい版がなければ、何も出さない", async () => {
    const updates = bridge(null);
    render(<AppUpdate bridge={updates} />);
    await waitFor(() => expect(updates.check).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("AC-14-14 新しい版があれば知らせ、押すと更新する", async () => {
    const updates = bridge("0.2.0");
    render(<AppUpdate bridge={updates} />);
    expect((await screen.findByRole("status")).textContent).toContain("0.2.0");
    fireEvent.click(screen.getByRole("button", { name: "更新して開き直す" }));
    await waitFor(() => expect(updates.install).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "更新しています" })).toHaveProperty("disabled", true);
  });

  it("AC-14-14 更新に失敗したら理由を出し、もう一度押せる", async () => {
    const updates = bridge(
      "0.2.0",
      vi.fn(async () => {
        throw new Error("署名が合いません");
      }),
    );
    render(<AppUpdate bridge={updates} />);
    fireEvent.click(await screen.findByRole("button", { name: "更新して開き直す" }));
    expect((await screen.findByRole("alert")).textContent).toContain("署名が合いません");
    expect(screen.getByRole("button", { name: "更新して開き直す" })).toBeTruthy();
  });

  it("確かめるのに失敗しても、何も出さない（オフラインなど）", async () => {
    const updates: AppUpdateBridge = {
      check: vi.fn(async () => {
        throw new Error("offline");
      }),
      install: vi.fn(async () => {}),
    };
    render(<AppUpdate bridge={updates} />);
    await waitFor(() => expect(updates.check).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
  });
});
