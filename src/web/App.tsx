import { useEffect, useRef, useState } from "preact/hooks";
import type { ItemView } from "../domain/changes";
import type { Lifetime } from "../domain/lifetime";
import { ulid } from "../domain/ulid";
import { DEFAULT_SETTINGS } from "../domain/validation";
import { type Api, browserApi, browserSyncDeps, type NewImage } from "./api";
import { browserImageDeps } from "./canvas";
import { type AddResult, Composer } from "./components/Composer";
import { Dots } from "./components/Dots";
import { SlotView } from "./components/SlotView";
import { type ImageDeps, prepareImage } from "./image-prep";
import { messageFor } from "./messages";
import { loadSlot, saveSlot } from "./slots";
import { Sync } from "./sync";
import { useNow } from "./use-now";
import { useSync } from "./use-sync";

type Clipboard = { writeText(text: string): Promise<void> };

type Props = { sync?: Sync; api?: Api; clipboard?: Clipboard; imageDeps?: ImageDeps };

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
}: Props) {
  const [sync] = useState(() => givenSync ?? new Sync(browserSyncDeps));
  const state = useSync(sync);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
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

  const select = (next: number) => {
    setSlot(next);
    saveSlot(localStorage, next);
  };

  const addText = async (body: string, lifetime: Lifetime | undefined): Promise<AddResult> => {
    const result = await api.addText({ id: ulid(Date.now()), slot, body, lifetime });
    if (!result.ok) return { ok: false, message: messageFor(result.problem) };
    sync.putItem(result.value);
    return { ok: true };
  };

  /** テキストをコピーする。1 回コピーで消える項目は、コピーできたら消す（AC-4-1、AC-6-4）。 */
  const copy = async (item: ItemView) => {
    try {
      await (clipboard ?? navigator.clipboard).writeText(item.body ?? "");
    } catch {
      setNotice("コピーできませんでした");
      return;
    }
    setNotice("コピーしました");
    if (item.lifetime !== "once") return;
    const result = await api.consumeItem(item.id);
    if (result.ok && result.value.consumed) sync.removeItem(item.id);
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

  return (
    <main
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (online && files.length > 0) void addImages(files);
      }}
    >
      <h1>kakitome</h1>
      {state.connected ? null : (
        <p class="offline" role="status">
          つながっていません
        </p>
      )}
      <Dots current={slot} onSelect={select} />
      <Composer
        onAdd={addText}
        disabled={!state.connected}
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
