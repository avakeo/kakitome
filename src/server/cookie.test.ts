import { describe, expect, it } from "vitest";
import { clearSessionCookie, readSessionToken, SESSION_COOKIE, sessionCookie } from "./cookie";

describe("セッションの Cookie（T-30）", () => {
  it("AC-8-4 Cookie は __Host- で始まり、HttpOnly、Secure、SameSite=Strict、Path=/ で、期限はログインから 30 日", () => {
    const expiresAt = Date.UTC(2030, 1, 6, 12, 0, 0);
    const header = sessionCookie("tok", expiresAt);
    const parts = header.split("; ");

    expect(SESSION_COOKIE).toBe("__Host-kakitome");
    expect(parts[0]).toBe("__Host-kakitome=tok");
    expect(parts).toEqual(
      expect.arrayContaining([
        "HttpOnly",
        "Secure",
        "SameSite=Strict",
        "Path=/",
        `Expires=${new Date(expiresAt).toUTCString()}`,
      ]),
    );
    expect(header).not.toMatch(/Domain=/i);
  });

  it("消すための Cookie は、同じ属性で期限を過去にする", () => {
    const header = clearSessionCookie();
    expect(header).toMatch(/^__Host-kakitome=; /);
    expect(header).toContain("Max-Age=0");
    expect(header).toContain("Secure");
    expect(header).toContain("Path=/");
  });

  it("Cookie ヘッダーからセッションのトークンだけを取り出す", () => {
    expect(readSessionToken("a=1; __Host-kakitome=abc; b=2")).toBe("abc");
    expect(readSessionToken("kakitome=abc")).toBeNull();
    expect(readSessionToken(null)).toBeNull();
  });
});
