import { describe, expect, it, vi } from "vitest";
import type { Api } from "./api";
import {
  type ClipboardSendDeps,
  decodeClipboard,
  type SendOutcome,
  sendClipboard,
} from "./clipboard-send";
import { fakeApi } from "./test/fake-api";
import { fakeImageDeps } from "./test/fake-image-deps";

/** Rust の take_clipboard_for_send が返す形（clipboard_send.rs と合わせる）。 */
function textPayload(slot: number, text: string): ArrayBuffer {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(2 + body.length);
  out[0] = 1;
  out[1] = slot;
  out.set(body, 2);
  return out.buffer;
}

function imagePayload(slot: number, width: number, height: number): ArrayBuffer {
  const out = new Uint8Array(10 + width * height * 4);
  out[0] = 2;
  out[1] = slot;
  const view = new DataView(out.buffer);
  view.setUint32(2, width, true);
  view.setUint32(6, height, true);
  out.fill(0x80, 10);
  return out.buffer;
}

function emptyPayload(slot: number): ArrayBuffer {
  return new Uint8Array([0, slot]).buffer;
}

/** 小さな PNG のふり（先頭 8 バイトだけ PNG の印）。 */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function deps(payload: ArrayBuffer, overrides: Partial<Api> = {}) {
  const finish = vi.fn(async (_outcome: SendOutcome) => {});
  const api = fakeApi(overrides);
  const toPng = vi.fn(async () => PNG);
  const value: ClipboardSendDeps = {
    take: vi.fn(async () => payload),
    finish,
    api,
    toPng,
    imageDeps: fakeImageDeps(),
    now: () => 1_700_000_000_000,
  };
  return { value, finish, api, toPng };
}

describe("クリップボードの中身を読む（T-111）", () => {
  it("AC-14-17 テキスト、画像、空を見分け、送る先のスロットも読む", () => {
    expect(decodeClipboard(textPayload(3, "メモ"))).toEqual({
      kind: "text",
      slot: 3,
      text: "メモ",
    });
    const image = decodeClipboard(imagePayload(1, 2, 3));
    expect(image).toMatchObject({ kind: "image", slot: 1, width: 2, height: 3 });
    expect(image.kind === "image" && image.rgba.length).toBe(24);
    expect(decodeClipboard(emptyPayload(0))).toEqual({ kind: "empty", slot: 0 });
  });

  it("AC-14-17 形が合わないものは空として扱う", () => {
    expect(decodeClipboard(new Uint8Array([]).buffer)).toEqual({ kind: "empty", slot: 0 });
    expect(decodeClipboard(new Uint8Array([9, 0]).buffer)).toEqual({ kind: "empty", slot: 0 });
    // 画素の数が幅と高さに合わない
    const broken = new Uint8Array(imagePayload(0, 2, 2)).slice(0, 12);
    expect(decodeClipboard(broken.buffer)).toEqual({ kind: "empty", slot: 0 });
  });
});

describe("クリップボードを送る（T-111）", () => {
  it("AC-14-15 AC-14-16 テキストは、送る先のスロットに既定の寿命で追加し、スロットの番号を知らせる", async () => {
    const { value, finish, api } = deps(textPayload(4, "パスワードかもしれない文字列"));

    await sendClipboard(value);

    expect(api.addText).toHaveBeenCalledTimes(1);
    const input = vi.mocked(api.addText).mock.calls[0]?.[0];
    expect(input).toMatchObject({ slot: 4, body: "パスワードかもしれない文字列" });
    // 寿命を付けないと、サーバーが既定の寿命にする（AC-6-1）
    expect(input?.lifetime).toBeUndefined();
    expect(input?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(finish).toHaveBeenCalledWith({ kind: "sent", slot: 4 });
  });

  it("AC-14-17 画像は PNG にしてから、画面と同じ処理を通して画像の項目にする", async () => {
    const { value, finish, api, toPng } = deps(imagePayload(2, 4, 3));

    await sendClipboard(value);

    expect(toPng).toHaveBeenCalledWith(4, 3, expect.any(Uint8Array));
    expect(api.getSettings).toHaveBeenCalled();
    expect(api.addImage).toHaveBeenCalledTimes(1);
    const input = vi.mocked(api.addImage).mock.calls[0]?.[0];
    expect(input?.slot).toBe(2);
    expect(input?.lifetime).toBeUndefined();
    // 縮小版も作る（AC-10-3）。fakeImageDeps は WebP を返す
    expect(input?.thumb.mime).toBe("image/webp");
    expect(finish).toHaveBeenCalledWith({ kind: "sent", slot: 2 });
  });

  it("AC-14-17 画像は上限を超えたら圧縮し、圧縮しても超えたら送らずに知らせる", async () => {
    const tooSmallLimit = {
      ok: true as const,
      value: { textLimitBytes: 1000, imageLimitBytes: 1, defaultLifetime: "24h" as const },
    };
    const { value, finish, api } = deps(imagePayload(0, 4, 3), {
      getSettings: vi.fn(async () => tooSmallLimit),
    });

    await sendClipboard(value);

    expect(api.addImage).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith({ kind: "tooLarge" });
  });

  it("AC-14-18 クリップボードが空なら、送らずに知らせる", async () => {
    const { value, finish, api } = deps(emptyPayload(0));

    await sendClipboard(value);

    expect(api.addText).not.toHaveBeenCalled();
    expect(api.addImage).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith({ kind: "empty" });
  });

  it("AC-14-18 送れなかった理由を、つながっていない・ログインしていない・上限・形式・空に分ける", async () => {
    const cases: [Parameters<typeof fakeApi>[0], SendOutcome][] = [
      [
        {
          addText: vi.fn(async () => ({
            ok: false as const,
            problem: { status: 0, type: "network" },
          })),
        },
        { kind: "offline" },
      ],
      [
        { addText: vi.fn(async () => ({ ok: false as const, problem: { status: 401 } })) },
        { kind: "loggedOut" },
      ],
      [
        {
          addText: vi.fn(async () => ({
            ok: false as const,
            problem: { status: 413, type: "text-too-large", limitBytes: 10 },
          })),
        },
        { kind: "tooLarge" },
      ],
      [
        {
          addText: vi.fn(async () => ({
            ok: false as const,
            problem: { status: 400, type: "blank" },
          })),
        },
        { kind: "empty" },
      ],
      [
        { addText: vi.fn(async () => ({ ok: false as const, problem: { status: 500 } })) },
        { kind: "failed" },
      ],
    ];
    for (const [overrides, expected] of cases) {
      const { value, finish } = deps(textPayload(0, "x"), overrides);
      await sendClipboard(value);
      expect(finish).toHaveBeenCalledWith(expected);
    }
  });

  it("AC-14-18 画像の形式が読めなければ、形式が違うと知らせる", async () => {
    const { value, finish, toPng } = deps(imagePayload(0, 1, 1));
    toPng.mockResolvedValueOnce(new Uint8Array([1, 2, 3, 4]));

    await sendClipboard(value);

    expect(finish).toHaveBeenCalledWith({ kind: "unsupported" });
  });

  it("AC-14-18 途中で例外が出ても、失敗として知らせる", async () => {
    const { value, finish } = deps(textPayload(0, "x"), {
      addText: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    await sendClipboard(value);

    expect(finish).toHaveBeenCalledWith({ kind: "failed" });
  });

  it("AC-14-18 通知に渡す結果には、項目の中身が入らない", async () => {
    const secret = "hunter2-とても秘密";
    const outcomes: SendOutcome[] = [];
    for (const overrides of [
      {},
      {
        addText: vi.fn(async () => ({
          ok: false as const,
          problem: { status: 500, title: secret },
        })),
      },
    ]) {
      const { value, finish } = deps(textPayload(5, secret), overrides);
      await sendClipboard(value);
      outcomes.push(...finish.mock.calls.map(([outcome]) => outcome));
    }
    expect(outcomes).toHaveLength(2);
    for (const outcome of outcomes) expect(JSON.stringify(outcome)).not.toContain("hunter2");
  });

  it("AC-14-13 送るときは項目の追加の API だけを呼び、差分も WebSocket も使わない", async () => {
    const calls: string[] = [];
    const api = fakeApi();
    const recorded = new Proxy(api, {
      get(target, key: keyof Api) {
        calls.push(key);
        return target[key];
      },
    });
    const { value } = deps(textPayload(0, "x"));
    await sendClipboard({ ...value, api: recorded });
    expect(calls).toEqual(["addText"]);
  });

  it("AC-14-15 Rust が送る操作を受け付けていなければ、何もせず、通知もしない", async () => {
    const { value, finish, api } = deps(textPayload(0, "x"));
    value.take = vi.fn(async () => {
      throw new Error("送る操作がされていません");
    });

    await sendClipboard(value);

    expect(api.addText).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });
});
