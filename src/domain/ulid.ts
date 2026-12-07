/**
 * ULID（https://github.com/ulid/spec）。項目の id に使う（design.md 2 章）。
 * 端末が id を作るので、送り直しても同じ項目になり、作った順に並ぶ。
 * 同じミリ秒の中では乱数の部分を 1 ずつ増やし、作った順に並ぶようにする（monotonic）。
 */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const TIME_LENGTH = 10;
const RANDOM_LENGTH = 16;
const MAX_TIME = 2 ** 48 - 1;

type Random = (length: number) => Uint8Array;

const cryptoRandom: Random = (length) => crypto.getRandomValues(new Uint8Array(length));

function encodeTime(time: number): string {
  let rest = time;
  let out = "";
  for (let i = 0; i < TIME_LENGTH; i++) {
    out = ALPHABET.charAt(rest % 32) + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}

/** Base32 の 1 桁（0〜31）を 16 個。 */
function randomDigits(random: Random): number[] {
  return Array.from(random(RANDOM_LENGTH), (byte) => byte & 31);
}

/** 末尾の桁から 1 を足す。全部の桁が 31 なら、これ以上増やせないので止まる。 */
function increment(digits: readonly number[]): number[] {
  const next = [...digits];
  for (let i = next.length - 1; i >= 0; i--) {
    if ((next[i] ?? 0) < 31) {
      next[i] = (next[i] ?? 0) + 1;
      return next;
    }
    next[i] = 0;
  }
  throw new Error("同じミリ秒に作れる ULID を使い切った");
}

export function createUlidFactory(random: Random = cryptoRandom): (now: number) => string {
  let lastTime = -1;
  let lastDigits: number[] = [];

  return (now: number): string => {
    if (!Number.isInteger(now) || now < 0 || now > MAX_TIME) {
      throw new Error(`ULID の時刻は 0〜${MAX_TIME} の整数: ${now}`);
    }
    // 同じミリ秒か、時計が戻ったときは、前の時刻のまま乱数の部分を増やす
    if (now <= lastTime) {
      lastDigits = increment(lastDigits);
    } else {
      lastTime = now;
      lastDigits = randomDigits(random);
    }
    return encodeTime(lastTime) + lastDigits.map((d) => ALPHABET.charAt(d)).join("");
  };
}

/** アプリ全体で使う ULID の作り手。 */
export const ulid = createUlidFactory();

const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** ULID の形か（先頭の文字は、時刻が 48 ビットに入るので 0〜7）。 */
export function isUlid(value: string): boolean {
  return ULID_PATTERN.test(value);
}
