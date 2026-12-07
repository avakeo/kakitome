import { useState } from "preact/hooks";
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

type Props = { sync?: Sync; api?: Api };

export function App({ sync: givenSync, api = browserApi }: Props) {
  const [sync] = useState(() => givenSync ?? new Sync(browserSyncDeps));
  const state = useSync(sync);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
  const now = useNow();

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
      <SlotView slot={slot} items={state.items} now={now} />
    </main>
  );
}
