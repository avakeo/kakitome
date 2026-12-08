import { runInDurableObject } from "cloudflare:test";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { describe, expect, it } from "vitest";
import { issueChallenge, takeChallenge } from "./challenges";
import { boardAt, MINUTE, T0 } from "./test-helpers";

async function withSql<T>(name: string, run: (sql: SqlStorage) => T): Promise<T> {
  const board = await boardAt(name, T0);
  return runInDurableObject(board, (_, state) => run(state.storage.sql));
}

describe("チャレンジ（T-31）", () => {
  it("@simplewebauthn/server が Worker の中で登録のオプションを作れる", async () => {
    const options = await generateRegistrationOptions({
      rpName: "kakitome",
      rpID: "example.com",
      userName: "me",
      challenge: new Uint8Array(32),
    });
    expect(options.rp.id).toBe("example.com");
    expect(options.pubKeyCredParams.map((p) => p.alg)).toContain(-7);
  });

  it("チャレンジは 32 バイトの乱数で、作るたびに違う", async () => {
    await withSql("challenge-random", (sql) => {
      const a = issueChallenge(sql, "login", T0);
      const b = issueChallenge(sql, "login", T0);
      expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(a).not.toBe(b);
    });
  });

  it("チャレンジは 1 回使うと使えない", async () => {
    await withSql("challenge-once", (sql) => {
      const challenge = issueChallenge(sql, "login", T0);
      expect(takeChallenge(sql, challenge, "login", T0 + 1)).toBe(true);
      expect(takeChallenge(sql, challenge, "login", T0 + 2)).toBe(false);
    });
  });

  it("5 分を過ぎたチャレンジは断る", async () => {
    await withSql("challenge-expired", (sql) => {
      const fresh = issueChallenge(sql, "login", T0);
      const stale = issueChallenge(sql, "login", T0);
      expect(takeChallenge(sql, fresh, "login", T0 + 5 * MINUTE - 1)).toBe(true);
      expect(takeChallenge(sql, stale, "login", T0 + 5 * MINUTE)).toBe(false);
    });
  });

  it("別の用途で作ったチャレンジは使えず、そのチャレンジも消える", async () => {
    await withSql("challenge-purpose", (sql) => {
      const challenge = issueChallenge(sql, "setup", T0);
      expect(takeChallenge(sql, challenge, "login", T0)).toBe(false);
      expect(takeChallenge(sql, challenge, "setup", T0)).toBe(false);
    });
  });

  it("作るときに、期限の切れたチャレンジを片付ける", async () => {
    await withSql("challenge-cleanup", (sql) => {
      issueChallenge(sql, "login", T0);
      issueChallenge(sql, "login", T0 + 5 * MINUTE);
      const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM challenges").one().n;
      expect(count).toBe(1);
    });
  });

  it("置いておくチャレンジは 50 個までにし、超えたら古いものから消す", async () => {
    await withSql("challenge-cap", (sql) => {
      const issued = Array.from({ length: 51 }, () => issueChallenge(sql, "login", T0));
      const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM challenges").one().n;
      expect(count).toBe(50);
      expect(takeChallenge(sql, issued[0] ?? "", "login", T0)).toBe(false);
      expect(takeChallenge(sql, issued[1] ?? "", "login", T0)).toBe(true);
      expect(takeChallenge(sql, issued[50] ?? "", "login", T0)).toBe(true);
    });
  });
});
