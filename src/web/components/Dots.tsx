import { SLOT_COLORS } from "../slots";

type Props = { current: number; onSelect: (slot: number) => void };

/** 7 つのドット。押すとスロットを切り替える（AC-1-1〜AC-1-3）。 */
export function Dots({ current, onSelect }: Props) {
  return (
    <nav class="dots" aria-label="スロット">
      {SLOT_COLORS.map((color, slot) => (
        <button
          key={color}
          type="button"
          class={slot === current ? "dot current" : "dot"}
          style={{ backgroundColor: color }}
          aria-label={`スロット ${slot + 1}`}
          aria-pressed={slot === current ? "true" : "false"}
          onClick={() => onSelect(slot)}
        />
      ))}
    </nav>
  );
}
