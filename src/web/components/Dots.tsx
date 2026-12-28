import { SLOT_COLORS } from "../slots";

type Props = {
  current: number;
  /** スロットごとに、項目があるか（AC-1-6）。渡さなければ、すべて項目ありとして塗る。 */
  filled?: readonly boolean[];
  onSelect: (slot: number) => void;
};

/** 7 つのドット。押すとスロットを切り替える（AC-1-1〜AC-1-3）。項目のないスロットは中が空いた丸にする（AC-1-6）。 */
export function Dots({ current, filled, onSelect }: Props) {
  return (
    <nav class="dots" aria-label="スロット">
      {SLOT_COLORS.map((color, slot) => (
        <button
          key={color}
          type="button"
          class={["dot", slot === current ? "current" : "", filled?.[slot] === false ? "empty" : ""]
            .filter(Boolean)
            .join(" ")}
          style={{ backgroundColor: color }}
          aria-label={`スロット ${slot + 1}`}
          aria-pressed={slot === current ? "true" : "false"}
          onClick={() => onSelect(slot)}
        />
      ))}
    </nav>
  );
}
