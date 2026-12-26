import { useEffect, useRef, useState } from "preact/hooks";
import type { ItemView } from "../domain/changes";
import { SNIFF_BYTES, sniffImageType } from "../domain/image-type";
import type { Lifetime } from "../domain/lifetime";
import { ulid } from "../domain/ulid";
import { DEFAULT_SETTINGS } from "../domain/validation";
import { type Account, browserAccount } from "./account";
import { type Api, browserApi, browserSyncDeps, type NewImage } from "./api";
import type { Autostart } from "./autostart";
import { browserImageDeps } from "./canvas";
import { type AddResult, Composer } from "./components/Composer";
import { Dots } from "./components/Dots";
import { Settings } from "./components/Settings";
import { filledSlots, SlotView } from "./components/SlotView";
import type { DesktopSettingsStore } from "./desktop-settings";
import { type EnterMode, loadEnterMode, saveEnterMode } from "./enter-mode";
import { type ImageDeps, prepareImage } from "./image-prep";
import { messageFor } from "./messages";
import { loadSlot, saveSlot, slotFromKey } from "./slots";
import { Sync } from "./sync";
import { useNow } from "./use-now";
import { useSync, type Visibility } from "./use-sync";

type Clipboard = { writeText(text: string): Promise<void> };

/** 画像をクリップボードに入れる。PNG の Promise をそのまま渡す（Safari は押した直後に write を呼ぶ必要がある）。 */
export type ImageClipboard = { write(png: Promise<Blob>): Promise<void> };

export type AppProps = {
  sync?: Sync;
  api?: Api;
  clipboard?: Clipboard;
  imageDeps?: ImageDeps;
  /** null なら、このブラウザは画像のコピーに対応していない（AC-4-3）。 */
  imageClipboard?: ImageClipboard | null;
  account?: Account;
  /** ログインが切れたとき（Gate がログイン画面に戻す）。 */
  onUnauthorized?: () => void;
  /** 窓の表示と非表示の知らせ（デスクトップ。T-95）。 */
  visibility?: Visibility | undefined;
  /** デスクトップで、Bearer で取った画像を blob: の URL にする（T-95）。 */
  imageSrc?: ((id: string, version: "original" | "thumb") => Promise<string>) | undefined;
  /** デスクトップだけ。自動起動の切り替え（AC-14-12）。 */
  autostart?: Autostart | undefined;
  /** デスクトップだけ。送る先のスロットとショートカットキー（AC-14-16、AC-14-19）。 */
  desktopSettings?: DesktopSettingsStore | undefined;
  /** デスクトップでは、Markdown のリンクをシステムのブラウザで開く（AC-14-11）。 */
  onOpenExternal?: ((url: string) => void) | undefined;
  /** デスクトップでは、パスキーの設定をこの URL（Web 版のトップ）で開く（AC-14-4）。 */
  settingsUrl?: string | undefined;
  /** デスクトップだけ。つないでいるサーバーと、変えるボタン（AC-15-12）。 */
  server?:
    | {
        address: string;
        onChange: () => void;
        qr?: (() => import("preact").ComponentChildren) | undefined;
      }
    | undefined;
};

/** このブラウザが PNG の画像をクリップボードに入れられるなら、その方法を返す。 */
function browserImageClipboard(): ImageClipboard | null {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return null;
  if (typeof ClipboardItem.supports === "function" && !ClipboardItem.supports("image/png")) {
    return null;
  }
  return { write: (png) => navigator.clipboard.write([new ClipboardItem({ "image/png": png })]) };
}

/** 送っている途中、または送れなかった画像（AC-3-6）。 */
type Pending = { image: NewImage; status: "sending" | "failed"; message?: string };

/** 「コピーしました」などを出しておく時間。 */
const NOTICE_MS = 2000;

/** 「元に戻す」を出しておく時間（AC-5-4）。サーバーが戻せるのは消してから 10 秒まで。 */
const UNDO_MS = 6000;

export function App({
  sync: givenSync,
  api = browserApi,
  clipboard,
  imageDeps = browserImageDeps,
  imageClipboard: givenImageClipboard,
  onUnauthorized,
  account = browserAccount,
  visibility,
  imageSrc,
  autostart,
  desktopSettings,
  onOpenExternal,
  settingsUrl,
  server,
}: AppProps) {
  const [view, setView] = useState<"board" | "settings">("board");
  const [imageClipboard] = useState(() =>
    givenImageClipboard === undefined ? browserImageClipboard() : givenImageClipboard,
  );
  const [sync] = useState(() => givenSync ?? new Sync(browserSyncDeps));
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;
  useState(() => {
    sync.onUnauthorized = () => unauthorizedRef.current?.();
  });
  const state = useSync(sync, visibility);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
  const [enterMode, setEnterMode] = useState(() => loadEnterMode(localStorage));
  const now = useNow();
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<ItemView | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [imageLimit, setImageLimit] = useState(DEFAULT_SETTINGS.imageLimitBytes);

  useEffect(() => {
    void api.getSettings().then((result) => {
      if (result.ok) setImageLimit(result.value.imageLimitBytes);
    });
  }, [api]);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (undo === null) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const changeEnterMode = (mode: EnterMode) => {
    setEnterMode(mode);
    saveEnterMode(localStorage, mode);
  };

  const select = (next: number) => {
    setSlot(next);
    saveSlot(localStorage, next);
  };

  /** Shift+Tab などで隣のスロットに移る（AC-1-7）。設定の画面では動かさない。 */
  const onSlotKeyRef = useRef<(event: KeyboardEvent) => void>(() => {});
  onSlotKeyRef.current = (event) => {
    const next = view === "board" ? slotFromKey(event, slot) : null;
    if (next === null) return;
    event.preventDefault();
    select(next);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onSlotKeyRef.current(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const addText = async (body: string, lifetime: Lifetime | undefined): Promise<AddResult> => {
    const result = await api.addText({ id: ulid(Date.now()), slot, body, lifetime });
    if (!result.ok) return { ok: false, message: messageFor(result.problem) };
    sync.putItem(result.value);
    return { ok: true };
  };

  /** 1 回コピーで消える項目は、コピー（または保存）できたら消す（AC-6-4）。 */
  const consumeIfOnce = async (item: ItemView) => {
    if (item.lifetime !== "once") return;
    const result = await api.consumeItem(item.id);
    if (result.ok && result.value.consumed) sync.removeItem(item.id);
  };

  /** 元の画像を取り、PNG にする（クリップボードに入れられるのは PNG だけのブラウザが多い）。 */
  const originalAsPng = async (item: ItemView): Promise<Blob> => {
    const result = await api.getImage(item.id, "original");
    if (!result.ok) throw new Error("画像を取れなかった");
    const blob = result.value;
    const mime = sniffImageType(new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer()));
    if (mime === null) throw new Error("画像の形式がわからない");
    if (mime === "image/png") return blob;
    const png = await imageDeps.encode(new Uint8Array(await blob.arrayBuffer()), mime, {
      mime: "image/png",
    });
    return new Blob([new Uint8Array(png.bytes)], { type: "image/png" });
  };

  /** テキストや画像をコピーする（AC-4-1、AC-4-2）。 */
  const copy = async (item: ItemView) => {
    try {
      if (item.kind === "image") {
        if (imageClipboard === null) throw new Error("画像のコピーに対応していない");
        await imageClipboard.write(originalAsPng(item));
      } else {
        await (clipboard ?? navigator.clipboard).writeText(item.body ?? "");
      }
    } catch {
      setNotice("コピーできませんでした");
      return;
    }
    setNotice("コピーしました");
    await consumeIfOnce(item);
  };

  /**
   * 画像を保存する（AC-4-3）。先に画像を取ってから保存を始め、そのあとで 1 回コピーの項目を消す。
   * 先に消すと、サーバーが画像を消してしまい、保存が途中で失敗するため。
   */
  const save = async (item: ItemView) => {
    const result = await api.getImage(item.id, "original");
    if (!result.ok) {
      setNotice("保存できませんでした");
      return;
    }
    const url = URL.createObjectURL(result.value);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kakitome-${item.id}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    await consumeIfOnce(item);
  };

  /** テキストを書き換える（AC-5-1、AC-5-2）。 */
  const edit = async (item: ItemView, body: string): Promise<AddResult> => {
    const result = await api.updateText(item.id, body);
    if (!result.ok) return { ok: false, message: messageFor(result.problem) };
    sync.putItem(result.value);
    return { ok: true };
  };

  /** 確認なしで消し、しばらく「元に戻す」を出す（AC-5-4）。 */
  const remove = async (item: ItemView) => {
    const result = await api.deleteItem(item.id);
    if (!result.ok && result.problem.status !== 404) {
      setNotice(messageFor(result.problem));
      return;
    }
    sync.removeItem(item.id);
    if (result.ok) setUndo(item);
  };

  const restore = async () => {
    if (undo === null) return;
    setUndo(null);
    const result = await api.restoreItem(undo.id);
    if (!result.ok) {
      setNotice(messageFor(result.problem));
      return;
    }
    sync.putItem(result.value);
  };

  const setStatus = (id: string, next: Pending | null) =>
    setPending((list) =>
      next === null
        ? list.filter((p) => p.image.id !== id)
        : list.some((p) => p.image.id === id)
          ? list.map((p) => (p.image.id === id ? next : p))
          : [...list, next],
    );

  /** 画像を送る。失敗したら、その項目に失敗と「もう一度送る」を出す（AC-3-6）。 */
  const send = async (image: NewImage) => {
    setStatus(image.id, { image, status: "sending" });
    const result = await api.addImage(image);
    if (!result.ok) {
      setStatus(image.id, { image, status: "failed", message: messageFor(result.problem) });
      return;
    }
    setStatus(image.id, null);
    sync.putItem(result.value);
  };

  /** 貼り付け、ドロップ、ファイルの選択で来た画像を、送る前の処理をしてから送る（AC-3-1〜AC-3-9）。 */
  const addImages = async (files: readonly File[], lifetime?: Lifetime) => {
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const prepared = await prepareImage(bytes, imageLimit, imageDeps).catch(() => null);
      if (prepared === null || !prepared.ok) {
        const type = prepared?.reason === "too-large" ? "image-too-large" : "unsupported-image";
        setNotice(messageFor({ status: 0, type, limitBytes: imageLimit }));
        continue;
      }
      const { original, thumb } = prepared;
      void send({ id: ulid(Date.now()), slot, lifetime, original, thumb });
    }
  };

  const online = state.connected;
  const addImagesRef = useRef(addImages);
  addImagesRef.current = addImages;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0 || !onlineRef.current) return;
      event.preventDefault();
      void addImagesRef.current(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const shownPending = pending.filter((p) => p.image.slot === slot);

  if (view === "settings") {
    return (
      <Settings
        account={account}
        onClose={() => setView("board")}
        onLoggedOut={() => onUnauthorized?.()}
        enterMode={enterMode}
        onEnterModeChange={changeEnterMode}
        autostart={autostart}
        desktopSettings={desktopSettings}
        onOpenPasskeyInBrowser={
          onOpenExternal && settingsUrl ? () => onOpenExternal(settingsUrl) : undefined
        }
        server={server}
      />
    );
  }

  return (
    <main
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (online && files.length > 0) void addImages(files);
      }}
    >
      <div class="app-head">
        <h1>kakitome</h1>
        <button type="button" onClick={() => setView("settings")}>
          設定
        </button>
      </div>
      {state.connected ? null : (
        <p class="offline" role="status">
          つながっていません
        </p>
      )}
      <Dots current={slot} filled={filledSlots(state.items, now)} onSelect={select} />
      <Composer
        onAdd={addText}
        disabled={!state.connected}
        enterMode={enterMode}
        onImages={(files, lifetime) => void addImages(files, lifetime)}
      />
      {shownPending.length > 0 ? (
        <ul class="items pending">
          {shownPending.map((p) => (
            <li class="item" key={p.image.id}>
              {p.status === "sending" ? (
                <span class="sending">送信中</span>
              ) : (
                <>
                  <span class="error">送れませんでした</span>
                  {p.message ? <span class="error-detail">{p.message}</span> : null}
                  <button
                    type="button"
                    onClick={() => void send(p.image)}
                    disabled={!state.connected}
                  >
                    もう一度送る
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <SlotView
        slot={slot}
        items={state.items}
        now={now}
        disabled={!state.connected}
        onCopy={copy}
        onEdit={edit}
        onDelete={remove}
        onSave={(item) => void save(item)}
        canCopyImage={imageClipboard !== null}
        imageSrc={imageSrc}
        onOpenExternal={onOpenExternal}
      />
      {undo ? (
        <p class="undo" role="status">
          消しました
          <button type="button" onClick={restore} disabled={!state.connected}>
            元に戻す
          </button>
        </p>
      ) : null}
      {notice ? (
        <p class="notice" role="status">
          {notice}
        </p>
      ) : null}
    </main>
  );
}
