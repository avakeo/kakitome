import type { ItemView } from "../../domain/changes";
import { isExpired } from "../../domain/lifetime";
import { type ItemActions, ItemCard } from "./ItemCard";

type Props = ItemActions & {
  slot: number;
  items: readonly ItemView[];
  now: number;
  disabled?: boolean;
  canCopyImage?: boolean;
};

/** そのスロットの、寿命の残っている項目を新しい順に並べる。 */
export function itemsInSlot(items: readonly ItemView[], slot: number, now: number): ItemView[] {
  return items
    .filter((item) => item.slot === slot && !isExpired(item.expiresAt, now))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
}

/** スロットの中身（AC-1-2、AC-1-5）。 */
export function SlotView({ slot, items, now, ...rest }: Props) {
  const shown = itemsInSlot(items, slot, now);
  if (shown.length === 0) return <p class="empty">まだ何もありません</p>;
  return (
    <ul class="items">
      {shown.map((item) => (
        <ItemCard key={item.id} item={item} now={now} {...rest} />
      ))}
    </ul>
  );
}
