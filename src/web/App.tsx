import { useState } from "preact/hooks";
import { browserSyncDeps } from "./api";
import { Dots } from "./components/Dots";
import { SlotView } from "./components/SlotView";
import { loadSlot, saveSlot } from "./slots";
import { Sync } from "./sync";
import { useSync } from "./use-sync";

type Props = { sync?: Sync };

export function App({ sync: given }: Props) {
  const [sync] = useState(() => given ?? new Sync(browserSyncDeps));
  const state = useSync(sync);
  const [slot, setSlot] = useState(() => loadSlot(localStorage));

  const select = (next: number) => {
    setSlot(next);
    saveSlot(localStorage, next);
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
      <SlotView slot={slot} items={state.items} now={Date.now()} />
    </main>
  );
}
