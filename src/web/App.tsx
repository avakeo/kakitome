import { useEffect, useState } from "preact/hooks";
import type { ItemView } from "../domain/changes";
import type { Lifetime } from "../domain/lifetime";
import { ulid } from "../domain/ulid";
import { type Api, browserApi, browserSyncDeps } from "./api";
import { type AddResult, Composer } from "./components/Composer";
import { Dots } from "./components/Dots";
import { SlotView } from "./components/SlotView";
import { messageFor } from "./messages";
import { loadSlot, saveSlot } from "./slots";
import { Sync } from "./sync";
import { useNow } from "./use-now";
import { useSync } from "./use-sync";

type Clipboard = { writeText(text: string): Promise<void> };

type Props = { sync?: Sync; api?: Api; clipboard?: Clipboard };

/** 「コピーしました」などを出しておく時間。 */
const NOTICE_MS = 2000;

/** 「元に戻す」を出しておく時間（AC-5-4）。サーバーが戻せるのは消してから 10 秒まで。 */
const UNDO_MS = 6000;

export function App({ sync: givenSync, api = browserApi, clipboard }: Props) {
  const [sync] = useState(() => givenSync ?? new Sync(browserSyncDeps));
  const state = useSync(sync);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
  const now = useNow();
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<ItemView | null>(null);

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

  return (
    <main>
      <h1>kakitome</h1>
      {state.connected ? null : (
        <p class="offline" role="status">
          つながっていません
        </p>
      )}
      <Dots current={slot} onSelect={select} />
      <Composer onAdd={addText} disabled={!state.connected} />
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
