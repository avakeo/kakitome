import type { ItemView } from "../../domain/changes";
import { isExpired } from "../../domain/lifetime";
import { SLOT_COLORS } from "../slots";
import { type ItemActions, ItemCard } from "./ItemCard";

type Props = ItemActions & {
  slot: number;
  items: readonly ItemView[];
  now: number;
  disabled?: boolean;
  canCopyImage?: boolean;
  imageSrc?: ((id: string, version: "original" | "thumb") => Promise<string>) | undefined;
  onOpenExternal?: ((url: string) => void) | undefined;
};

/** そのスロットの、寿命の残っている項目を新しい順に並べる。 */
export function itemsInSlot(items: readonly ItemView[], slot: number, now: number): ItemView[] {
  return items
    .filter((item) => item.slot === slot && !isExpired(item.expiresAt, now))
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
}

/** スロットごとに、寿命の残っている項目があるか（AC-1-6）。 */
export function filledSlots(items: readonly ItemView[], now: number): boolean[] {
  const filled = SLOT_COLORS.map(() => false);
  for (const item of items) {
    if (!isExpired(item.expiresAt, now)) filled[item.slot] = true;
  }
  return filled;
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
