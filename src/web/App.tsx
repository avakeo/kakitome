import { useState } from "preact/hooks";
import type { ItemView } from "../domain/changes";
import { Dots } from "./components/Dots";
import { SlotView } from "./components/SlotView";
import { loadSlot, saveSlot } from "./slots";

export function App() {
  const [slot, setSlot] = useState(() => loadSlot(localStorage));
  const items: ItemView[] = [];

  const select = (next: number) => {
    setSlot(next);
    saveSlot(localStorage, next);
  };

  return (
    <main>
      <h1>kakitome</h1>
      <Dots current={slot} onSelect={select} />
      <SlotView slot={slot} items={items} now={Date.now()} />
    </main>
  );
}
