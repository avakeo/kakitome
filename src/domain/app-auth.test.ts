import { describe, expect, it } from "vitest";
import {
  appSessionLabel,
  isAppDevice,
  isLoopbackPort,
  isPkceValue,
  newPkceVerifier,
  pkceChallenge,
} from "./app-auth";

describe("アプリのログインの値（T-91）", () => {
  it("AC-14-7 戻り先の番号は 1024〜65535 の整数だけを受け付ける", () => {
    for (const value of [1024, 49152, 65535]) expect(isLoopbackPort(value)).toBe(true);
    for (const value of [0, 80, 1023, 65536, 1024.5, "49152", null]) {
      expect(isLoopbackPort(value)).toBe(false);
    }
  });

  it("AC-14-7 PKCE の値は 43 文字の base64url だけを受け付ける", () => {
    expect(isPkceValue("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(true);
    expect(isPkceValue("short")).toBe(false);
    expect(isPkceValue("A".repeat(42))).toBe(false);
    expect(isPkceValue("A".repeat(44))).toBe(false);
    expect(isPkceValue(`${"A".repeat(42)}+`)).toBe(false);
  });

  it("AC-14-7 検証値から、RFC 7636 の例と同じ S256 のチャレンジを作る", async () => {
    await expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).resolves.toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("AC-14-7 検証値は 32 バイトの乱数から作り、毎回変わる", () => {
    const first = newPkceVerifier();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newPkceVerifier()).not.toBe(first);
  });

  it("AC-14-8 端末の名前は「kakitome アプリ（mac）」の形にする", () => {
    expect(appSessionLabel("mac")).toBe("kakitome アプリ（mac）");
    expect(appSessionLabel("windows")).toBe("kakitome アプリ（windows）");
    expect(isAppDevice("mac")).toBe(true);
    expect(isAppDevice("windows")).toBe(true);
    expect(isAppDevice("linux")).toBe(false);
  });
});
