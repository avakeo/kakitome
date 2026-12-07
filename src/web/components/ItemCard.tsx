import { useState } from "preact/hooks";
import type { ItemView } from "../../domain/changes";
import { remainingLabel } from "../../domain/lifetime";

/** これより多い行は折りたたむ（AC-2-7）。 */
export const COLLAPSE_LINES = 5;

type Props = {
  item: ItemView;
  now: number;
  onCopy?: (item: ItemView) => void;
};

/** 1 つの項目。テキストは 5 行を超えたら折りたたみ、残り時間を出す（AC-2-7、AC-2-8、AC-6-5）。 */
export function ItemCard({ item, now, onCopy }: Props) {
  const [open, setOpen] = useState(false);
  const text = item.body ?? "";
  const lines = text.split("\n");
  const collapsible = item.kind === "text" && lines.length > COLLAPSE_LINES;
  const shown = collapsible && !open ? lines.slice(0, COLLAPSE_LINES).join("\n") : text;

  return (
    <li class="item">
      {item.kind === "text" ? (
        <div
          class={collapsible && !open ? "item-body collapsed" : "item-body"}
          data-testid="item-body"
        >
          {shown}
        </div>
      ) : null}
      <div class="item-footer">
        <span class="remaining">{remainingLabel(item, now)}</span>
        {collapsible ? (
          <button type="button" class="link" onClick={() => setOpen(!open)}>
            {open ? "閉じる" : "全文を見る"}
          </button>
        ) : null}
        <button type="button" onClick={() => onCopy?.(item)}>
          コピー
        </button>
      </div>
    </li>
  );
}
