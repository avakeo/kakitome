import { useState } from "preact/hooks";
import type { ItemView } from "../../domain/changes";
import { remainingLabel } from "../../domain/lifetime";
import type { AddResult } from "./Composer";

/** これより多い行は折りたたむ（AC-2-7）。 */
export const COLLAPSE_LINES = 5;

/** 項目のボタンが呼ぶ処理。 */
export type ItemActions = {
  onCopy?: (item: ItemView) => void;
  onEdit?: (item: ItemView, body: string) => Promise<AddResult>;
  onDelete?: (item: ItemView) => void;
};

type Props = ItemActions & {
  item: ItemView;
  now: number;
  /** つながっていないときは、書き込むボタンを押せなくする。 */
  disabled?: boolean;
};

/** 1 つの項目。テキストは 5 行を超えたら折りたたみ、残り時間を出す（AC-2-7、AC-2-8、AC-6-5）。 */
export function ItemCard({ item, now, disabled = false, onCopy, onEdit, onDelete }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const text = item.body ?? "";
  const lines = text.split("\n");
  const collapsible = item.kind === "text" && lines.length > COLLAPSE_LINES;
  const shown = collapsible && !open ? lines.slice(0, COLLAPSE_LINES).join("\n") : text;

  const startEdit = () => {
    setDraft(text);
    setError(null);
  };
  const cancelEdit = () => {
    setDraft(null);
    setError(null);
  };
  /** 書き換えを保存する。断られたら理由を出し、書き換え中のままにする（AC-5-1、AC-5-2）。 */
  const save = async () => {
    if (draft === null || onEdit === undefined) return;
    setSaving(true);
    const result = await onEdit(item, draft);
    setSaving(false);
    if (result.ok) cancelEdit();
    else setError(result.message);
  };

  if (draft !== null) {
    return (
      <li class="item">
        <textarea
          aria-label="書き換える"
          value={draft}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        {error ? (
          <p class="error" role="alert">
            {error}
          </p>
        ) : null}
        <div class="item-footer">
          <button type="button" onClick={save} disabled={disabled || saving || draft.trim() === ""}>
            保存
          </button>
          <button type="button" onClick={cancelEdit}>
            やめる
          </button>
        </div>
      </li>
    );
  }

  return (
    <li class="item">
      {item.kind === "text" ? (
        <div
          class={collapsible && !open ? "item-body collapsed" : "item-body"}
          data-testid="item-body"
        >
          {shown}
        </div>
      ) : (
        <img
          class="item-image"
          src={`/api/images/${encodeURIComponent(item.id)}?v=thumb`}
          alt="画像"
          loading="lazy"
        />
      )}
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
        {item.kind === "text" && onEdit ? (
          <button type="button" onClick={startEdit} disabled={disabled}>
            編集
          </button>
        ) : null}
        {onDelete ? (
          <button type="button" onClick={() => onDelete(item)} disabled={disabled}>
            削除
          </button>
        ) : null}
      </div>
    </li>
  );
}
