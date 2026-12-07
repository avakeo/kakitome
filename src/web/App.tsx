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

export function App({ sync: givenSync, api = browserApi, clipboard }: Props) {
  const [sync] = useState(() => givenSync ?? new Sync(browserSyncDeps));
  const state = useSync(sync);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
  const now = useNow();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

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
      <SlotView slot={slot} items={state.items} now={now} onCopy={copy} />
      {notice ? (
        <p class="notice" role="status">
          {notice}
        </p>
      ) : null}
    </main>
  );
}
