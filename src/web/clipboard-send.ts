import { ulid } from "../domain/ulid";
import type { Api } from "./api";
import { type ImageDeps, prepareImage } from "./image-prep";
import type { Problem } from "./messages";

/**
 * 送った結果。Rust がこれを見て、決まった文の通知を出す（AC-14-18）。
 * 通知に中身が出ないように、項目の中身やサーバーの文言は入れない。
 */
export type SendOutcome =
  | { kind: "sent"; slot: number }
  | { kind: "empty" }
  | { kind: "unsupported" }
  | { kind: "tooLarge" }
  | { kind: "offline" }
  | { kind: "loggedOut" }
  | { kind: "failed" };

/** Rust から受け取ったクリップボードの中身と、送る先のスロット。 */
export type ClipboardContent =
  | { kind: "empty"; slot: number }
  | { kind: "text"; slot: number; text: string }
  | { kind: "image"; slot: number; width: number; height: number; rgba: Uint8Array };

export type ClipboardSendDeps = {
  /** Rust からクリップボードを受け取る。送る操作がされていなければ失敗する。 */
  take(): Promise<ArrayBuffer>;
  /** 結果を Rust に返し、通知してもらう。 */
  finish(outcome: SendOutcome): Promise<void>;
  api: Pick<Api, "addText" | "addImage" | "getSettings">;
  /** RGBA の画素を PNG にする（OffscreenCanvas）。 */
  toPng(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array>;
  imageDeps: ImageDeps;
  now(): number;
};

/** 中身の種類（apps/desktop/src-tauri/src/clipboard_send.rs と合わせる）。 */
const KIND_TEXT = 1;
const KIND_IMAGE = 2;
/** 画像の前置き：種類、スロット、幅（u32 LE）、高さ（u32 LE）。 */
const IMAGE_HEADER = 10;

/**
 * Rust が返すバイト列を読む。1 バイト目が種類、2 バイト目が送る先のスロット。
 * テキストはそのあとに UTF-8、画像は幅と高さのあとに RGBA の画素が続く。
 * 形が合わないものは空として扱う。
 */
export function decodeClipboard(payload: ArrayBuffer): ClipboardContent {
  const bytes = new Uint8Array(payload);
  const slot = bytes[1] ?? 0;
  if (bytes[0] === KIND_TEXT) {
    return { kind: "text", slot, text: new TextDecoder().decode(bytes.subarray(2)) };
  }
  if (bytes[0] === KIND_IMAGE && bytes.length >= IMAGE_HEADER) {
    const view = new DataView(payload);
    const width = view.getUint32(2, true);
    const height = view.getUint32(6, true);
    const rgba = bytes.subarray(IMAGE_HEADER);
    if (width > 0 && height > 0 && rgba.length === width * height * 4) {
      return { kind: "image", slot, width, height, rgba };
    }
  }
  return { kind: "empty", slot: bytes.length >= 2 ? slot : 0 };
}

/** API の失敗を、通知の理由に分ける（AC-14-18）。 */
function outcomeFor(problem: Problem): SendOutcome {
  if (problem.type === "network" || problem.status === 0) return { kind: "offline" };
  if (problem.status === 401) return { kind: "loggedOut" };
  switch (problem.type) {
    case "text-too-large":
    case "image-too-large":
      return { kind: "tooLarge" };
    case "unsupported-image":
      return { kind: "unsupported" };
    case "blank":
      return { kind: "empty" };
    default:
      return { kind: "failed" };
  }
}

/** 中身を送る。WebSocket も差分も使わず、追加の API だけを呼ぶ（AC-14-13 の例外）。 */
async function send(content: ClipboardContent, deps: ClipboardSendDeps): Promise<SendOutcome> {
  const id = ulid(deps.now());
  if (content.kind === "empty") return { kind: "empty" };
  if (content.kind === "text") {
    // 寿命は付けない。サーバーが既定の寿命にする（AC-14-16）
    const result = await deps.api.addText({ id, slot: content.slot, body: content.text });
    return result.ok ? { kind: "sent", slot: content.slot } : outcomeFor(result.problem);
  }
  const settings = await deps.api.getSettings();
  if (!settings.ok) return outcomeFor(settings.problem);
  const png = await deps.toPng(content.width, content.height, content.rgba);
  // 画面から追加するときと同じ処理（AC-3-8、AC-3-9、AC-10-3）
  const prepared = await prepareImage(png, settings.value.imageLimitBytes, deps.imageDeps);
  if (!prepared.ok) {
    return prepared.reason === "too-large" ? { kind: "tooLarge" } : { kind: "unsupported" };
  }
  const result = await deps.api.addImage({
    id,
    slot: content.slot,
    original: prepared.original,
    thumb: prepared.thumb,
  });
  return result.ok ? { kind: "sent", slot: content.slot } : outcomeFor(result.problem);
}

/**
 * 窓を開かずに、クリップボードの中身を送る（AC-14-15〜AC-14-18）。
 * Rust が送る操作を受け付けていなければ、何もしない。
 */
export async function sendClipboard(deps: ClipboardSendDeps): Promise<void> {
  let payload: ArrayBuffer;
  try {
    payload = await deps.take();
  } catch {
    return;
  }
  let outcome: SendOutcome;
  try {
    outcome = await send(decodeClipboard(payload), deps);
  } catch {
    outcome = { kind: "failed" };
  }
  await deps.finish(outcome).catch(() => {});
}
