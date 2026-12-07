import type { ItemView } from "../../domain/changes";
import { isExpired } from "../../domain/lifetime";
import { ItemCard } from "./ItemCard";

type Props = {
  slot: number;
  items: readonly ItemView[];
  now: number;
  onCopy?: (item: ItemView) => void;
};

/** そのスロットの、寿命の残っている項目を新しい順に並べる。 */
export function itemsInSlot(items: readonly ItemView[], slot: number, now: number): ItemView[] {
  return items
    .filter((item) => item.slot === slot && !isExpired(item.expiresAt, now))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
}

/** スロットの中身（AC-1-2、AC-1-5）。 */
export function SlotView({ slot, items, now, onCopy }: Props) {
  const shown = itemsInSlot(items, slot, now);
  if (shown.length === 0) return <p class="empty">まだ何もありません</p>;
  return (
    <ul class="items">
      {shown.map((item) => (
        <ItemCard key={item.id} item={item} now={now} {...(onCopy ? { onCopy } : {})} />
      ))}
    </ul>
  );
}
