import { describe, expect, it } from "vitest";
import { appLoginCallbackUrl, parseAppLoginQuery } from "./app-login";

const STATE = "STATE0123456789abcdefghij";
const CODE_CHALLENGE = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

function query(values: Record<string, string> = {}) {
  return new URLSearchParams({
    port: "49152",
    state: STATE,
    code_challenge: CODE_CHALLENGE,
    device: "mac",
    ...values,
  });
}

describe("アプリのログインの画面の URL（T-93）", () => {
  it("AC-14-7 アプリのログインの URL を読む", () => {
    const result = parseAppLoginQuery(query());
    expect(result).toEqual({
      ok: true,
      params: {
        port: 49152,
        state: STATE,
        codeChallenge: CODE_CHALLENGE,
        device: "mac",
        purpose: "login",
        sessionId: null,
      },
    });
  });

  it("AC-14-7 127.0.0.1 以外の戻り先と、1024 未満の番号を断る", () => {
    for (const port of ["1023", "80", "0", "65536", "49152.5", ""]) {
      expect(parseAppLoginQuery(query({ port })).ok).toBe(false);
    }
    for (const extra of [
      { redirect_uri: "https://evil.example/callback" },
      { redirect: "http://127.0.0.1:49152/callback" },
      { host: "evil.example" },
      { origin: "https://evil.example" },
    ]) {
      expect(parseAppLoginQuery(query(extra)).ok).toBe(false);
    }
  });

  it("AC-14-7 戻り先は http://127.0.0.1:<番号>/callback だけにする", () => {
    expect(appLoginCallbackUrl({ port: 49152 }, "code_1", "state-1")).toBe(
      "http://127.0.0.1:49152/callback?code=code_1&state=state-1",
    );
    expect(appLoginCallbackUrl({ port: 49152 }, "a b&c", "x/y?z")).toBe(
      "http://127.0.0.1:49152/callback?code=a+b%26c&state=x%2Fy%3Fz",
    );
  });

  it("AC-14-10 確かめ直しは purpose=reauth とセッションの id が要る", () => {
    const reauth = parseAppLoginQuery(query({ purpose: "reauth", session: "01JAPP" }));
    expect(reauth).toEqual({
      ok: true,
      params: {
        port: 49152,
        state: STATE,
        codeChallenge: CODE_CHALLENGE,
        device: "mac",
        purpose: "reauth",
        sessionId: "01JAPP",
      },
    });
    expect(parseAppLoginQuery(query({ purpose: "reauth" })).ok).toBe(false);
    expect(parseAppLoginQuery(query({ purpose: "reauth", session: "" })).ok).toBe(false);
    expect(parseAppLoginQuery(query({ purpose: "logout", session: "01JAPP" })).ok).toBe(false);
  });

  it("AC-14-7 おかしい値の URL は断る", () => {
    expect(parseAppLoginQuery(query({ code_challenge: "short" })).ok).toBe(false);
    expect(parseAppLoginQuery(query({ device: "linux" })).ok).toBe(false);
    expect(parseAppLoginQuery(query({ state: "" })).ok).toBe(false);
    expect(parseAppLoginQuery(query({ state: "x".repeat(201) })).ok).toBe(false);
    // 同じ名前の値を 2 つ渡されたら、どちらを使うか決めずに断る
    const duplicated = query();
    duplicated.append("port", "50000");
    expect(parseAppLoginQuery(duplicated).ok).toBe(false);
  });
});
