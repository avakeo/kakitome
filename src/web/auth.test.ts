import { describe, expect, it } from "vitest";
import { authMessage, deviceLabel } from "./auth";

describe("ログインまわりの小さな関数（T-72）", () => {
  it("端末の名前を、OS とブラウザから作る", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("iPhone の Safari");
    expect(
      deviceLabel(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
      ),
    ).toBe("Windows の Edge");
    expect(deviceLabel("")).toBe("不明な端末");
  });

  it("サーバーの title をそのまま出し、つながらなければその旨を出す", () => {
    expect(authMessage({ status: 401, title: "設定トークンが違うか、使用済みです" })).toBe(
      "設定トークンが違うか、使用済みです",
    );
    expect(authMessage({ status: 0, type: "network" })).toBe("サーバーにつながりませんでした");
  });
});
