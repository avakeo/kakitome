import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppLogin, type AppLoginAuthorize } from "./AppLogin";

afterEach(cleanup);

const STATE = "STATE0123456789abcdefghij";
const CODE_CHALLENGE = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

function search(values: Record<string, string> = {}) {
  return `?${new URLSearchParams({
    port: "49152",
    state: STATE,
    code_challenge: CODE_CHALLENGE,
    device: "mac",
    ...values,
  })}`;
}

describe("アプリのログインの画面（T-93）", () => {
  it("AC-14-7 パスキーで確かめ、127.0.0.1 の戻り先へ認可コードを返す", async () => {
    const authorize = vi.fn<AppLoginAuthorize>(async () => ({ ok: true, code: "CODE_1" }));
    const navigate = vi.fn();
    render(<AppLogin query={search()} authorize={authorize} navigate={navigate} />);

    expect(screen.getByText("kakitome アプリ（mac）にログインを許可します")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "パスキーでログイン" }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        "http://127.0.0.1:49152/callback?code=CODE_1&state=STATE0123456789abcdefghij",
      ),
    );
    expect(authorize).toHaveBeenCalledWith({
      port: 49152,
      state: STATE,
      codeChallenge: CODE_CHALLENGE,
      device: "mac",
      purpose: "login",
      sessionId: null,
    });
  });

  it("AC-14-10 確かめ直しも同じ画面で、パスキーで確かめる", async () => {
    const authorize = vi.fn<AppLoginAuthorize>(async () => ({ ok: true, code: "CODE_2" }));
    const navigate = vi.fn();
    render(
      <AppLogin
        query={search({ purpose: "reauth", session: "01JAPP" })}
        authorize={authorize}
        navigate={navigate}
      />,
    );

    expect(
      screen.getByText("kakitome アプリ（mac）で、確かめ直しが要る操作の前にパスキーで確かめます"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "パスキーで確かめ直す" }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        "http://127.0.0.1:49152/callback?code=CODE_2&state=STATE0123456789abcdefghij",
      ),
    );
    expect(authorize).toHaveBeenCalledWith({
      port: 49152,
      state: STATE,
      codeChallenge: CODE_CHALLENGE,
      device: "mac",
      purpose: "reauth",
      sessionId: "01JAPP",
    });
  });

  it("AC-14-7 戻り先やパスキーがおかしいときは、認可コードを返さない", async () => {
    const authorize = vi.fn<AppLoginAuthorize>(async () => ({
      ok: false,
      message: "パスキーの操作が取り消されました",
    }));
    const navigate = vi.fn();
    render(<AppLogin query={search()} authorize={authorize} navigate={navigate} />);

    fireEvent.click(screen.getByRole("button", { name: "パスキーでログイン" }));
    await waitFor(() => expect(screen.getByText("パスキーの操作が取り消されました")).toBeTruthy());
    expect(navigate).not.toHaveBeenCalled();
  });

  it("AC-14-7 127.0.0.1 以外の戻り先と、1024 未満の番号では画面を出さない", () => {
    for (const query of [
      search({ port: "80" }),
      search({ redirect_uri: "https://evil.example" }),
    ]) {
      cleanup();
      render(<AppLogin query={query} />);
      expect(screen.queryByRole("button", { name: "パスキーでログイン" })).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    }
  });
});
