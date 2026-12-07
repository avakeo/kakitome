import { describe, expect, it } from "vitest";
import { createUlidFactory, isUlid } from "./ulid";

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const zeros = (n: number) => new Uint8Array(n);
const ones = (n: number) => new Uint8Array(n).fill(0xff);

describe("ULID", () => {
  it("26 文字で、Crockford の Base32（I・L・O・U を使わない）だけでできている", () => {
    const ulid = createUlidFactory();
    for (let i = 0; i < 100; i++) expect(ulid(Date.now())).toMatch(CROCKFORD);
  });

  it("先頭の 10 文字に時刻が入る（ULID の仕様の例と同じになる）", () => {
    const ulid = createUlidFactory(zeros);
    expect(ulid(1469918176385)).toBe("01ARYZ6S410000000000000000");
  });

  it("同じミリ秒に作っても重ならず、作った順に並ぶ", () => {
    const ulid = createUlidFactory();
    const now = Date.UTC(2026, 11, 7);
    const made = Array.from({ length: 1000 }, () => ulid(now));
    expect(new Set(made).size).toBe(1000);
    expect([...made].sort()).toEqual(made);
  });

  it("後の時刻で作ったものは、前の時刻のものより後ろに並ぶ", () => {
    const ulid = createUlidFactory(ones);
    const first = ulid(1000);
    const second = ulid(1001);
    expect(first < second).toBe(true);
  });

  it("時計が戻っても、前に作ったものより後ろに並ぶ", () => {
    const ulid = createUlidFactory();
    const first = ulid(5000);
    const second = ulid(4000);
    expect(first < second).toBe(true);
  });

  it("同じミリ秒で乱数の部分を使い切ったら、重なるものを作らずに止まる", () => {
    const ulid = createUlidFactory(ones);
    ulid(1000);
    expect(() => ulid(1000)).toThrow(/使い切った/);
  });

  it("48 ビットに入らない時刻は断る", () => {
    const ulid = createUlidFactory();
    expect(() => ulid(-1)).toThrow(/ULID の時刻/);
    expect(() => ulid(2 ** 48)).toThrow(/ULID の時刻/);
  });
});

describe("ULID の形か", () => {
  it("作った ULID は ULID の形とみなす", () => {
    const ulid = createUlidFactory();
    expect(isUlid(ulid(Date.now()))).toBe(true);
    expect(isUlid("7ZZZZZZZZZZZZZZZZZZZZZZZZZ")).toBe(true);
  });

  it("長さ、使わない文字（I・L・O・U）、小文字、48 ビットを超える時刻は ULID の形とみなさない", () => {
    for (const bad of [
      "",
      "01ARYZ6S41000000000000000",
      "01ARYZ6S4100000000000000000",
      "01ARYZ6S4I0000000000000000",
      "01ARYZ6S4U0000000000000000",
      "01aryz6s410000000000000000",
      "8ZZZZZZZZZZZZZZZZZZZZZZZZZ",
      "../../etc/passwd000000000",
    ]) {
      expect(isUlid(bad), bad).toBe(false);
    }
  });
});
