import { useEffect, useMemo, useState } from "preact/hooks";
import type { ItemView } from "../../domain/changes";
import { remainingLabel, remainingRatio } from "../../domain/lifetime";
import { imageUrl } from "../api";
import type { AddResult } from "./Composer";
import { CopyIcon, DeleteIcon, EditIcon, SaveIcon } from "./icons";

/** これより多い行は折りたたむ（AC-2-7）。 */
export const COLLAPSE_LINES = 5;

/** 項目のボタンが呼ぶ処理。 */
export type ItemActions = {
  onCopy?: (item: ItemView) => void;
  onEdit?: (item: ItemView, body: string) => Promise<AddResult>;
  onDelete?: (item: ItemView) => void;
  /** 保存のリンクを押したとき（画像のコピーに対応していないブラウザ）。 */
  onSave?: (item: ItemView) => void;
};

export type MarkdownLoader = () => Promise<Pick<typeof import("../markdown"), "renderMarkdown">>;

const defaultLoadMarkdown: MarkdownLoader = () => import("../markdown");

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

type Props = ItemActions & {
  item: ItemView;
  now: number;
  /** つながっていないときは、書き込むボタンを押せなくする。 */
  disabled?: boolean;
  /** Markdown の部品を読み込む。テストでは差し替える（AC-10-4）。 */
  loadMarkdown?: MarkdownLoader;
  /** ブラウザが画像のコピーに対応しているか。対応していなければ保存のリンクを出す（AC-4-3）。 */
  canCopyImage?: boolean;
  /** デスクトップでは、Bearer で取った画像を blob: の URL にして渡す（T-95）。 */
  imageSrc?: ((id: string, version: "original" | "thumb") => Promise<string>) | undefined;
  /** デスクトップでは、Markdown のリンクをシステムのブラウザで開く（AC-14-11）。 */
  onOpenExternal?: ((url: string) => void) | undefined;
};

/** 1 つの項目。テキストは 5 行を超えたら折りたたみ、残り時間を出す（AC-2-7、AC-2-8、AC-6-5）。 */
export function ItemCard({
  item,
  now,
  disabled = false,
  canCopyImage = true,
  imageSrc,
  onOpenExternal,
  onCopy,
  onEdit,
  onDelete,
  onSave,
  loadMarkdown = defaultLoadMarkdown,
}: Props) {
  const [renderMarkdown, setRenderMarkdown] = useState<((text: string) => string) | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const text = item.body ?? "";
  const lines = text.split("\n");
  const collapsible = item.kind === "text" && lines.length > COLLAPSE_LINES;
  const shown = collapsible && !open ? lines.slice(0, COLLAPSE_LINES).join("\n") : text;
  const markdown = useMemo(
    () => (renderMarkdown && item.kind === "text" ? renderMarkdown(shown) : null),
    [renderMarkdown, shown, item.kind],
  );
  const ratio = remainingRatio(item, now);

  /**
   * 画像の URL。デスクトップでは `<img>` が Authorization を送れないので、
   * Bearer で取った画像を blob: の URL にする（T-95）。
   */
  const directSrc = imageUrl(item.id, "thumb");
  const [loadedSrc, setLoadedSrc] = useState(directSrc);
  useEffect(() => {
    setLoadedSrc(directSrc);
    if (item.kind !== "image" || imageSrc === undefined) return;
    let alive = true;
    let loaded: string | null = null;
    imageSrc(item.id, "thumb")
      .then((url) => {
        loaded = url;
        if (alive) setLoadedSrc(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (loaded?.startsWith("blob:")) URL.revokeObjectURL(loaded);
    };
  }, [item.id, item.kind, directSrc, imageSrc]);

  /** テキストの項目を出したら Markdown の部品を読み込む。読み込めなければ元の文字のまま（AC-11-2、AC-10-4）。 */
  useEffect(() => {
    if (item.kind !== "text") return;
    let alive = true;
    loadMarkdown()
      .then((module) => {
        if (alive) setRenderMarkdown(() => module.renderMarkdown);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.kind, loadMarkdown]);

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

  /**
   * Markdown のリンクを押したとき。デスクトップでは、窓の中ではなく
   * システムのブラウザで開く（AC-14-11）。ブラウザでは何もしない。
   */
  const onMarkdownClick = (event: MouseEvent) => {
    if (!onOpenExternal) return;
    const anchor = (event.target as Element | null)?.closest?.(
      "a[href]",
    ) as HTMLAnchorElement | null;
    if (!anchor) return;
    event.preventDefault();
    onOpenExternal(anchor.href);
  };

  /** カードのボタン以外のところを押したら、コピー（または保存）する（AC-4-4）。 */
  const onCardClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    if (target?.closest("button, a, input, textarea, select, label")) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString() !== "") return;
    if (item.kind === "image" && !canCopyImage) onSave?.(item);
    else onCopy?.(item);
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
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは、カードの中のコピーボタンを使う
    <li class="item item-copyable" onClick={onCardClick}>
      <fieldset class="item-actions" aria-label="項目の操作">
        {item.kind === "image" && !canCopyImage ? (
          <a
            class="icon-button"
            href={imageUrl(item.id, "original")}
            download={`kakitome-${item.id}.${EXTENSIONS[item.imageMime ?? ""] ?? "img"}`}
            aria-label="保存"
            title="保存"
            onClick={(event) => {
              if (!onSave) return;
              event.preventDefault();
              onSave(item);
            }}
          >
            <SaveIcon />
          </a>
        ) : (
          <button
            type="button"
            class="icon-button"
            aria-label="コピー"
            title="コピー"
            onClick={() => onCopy?.(item)}
          >
            <CopyIcon />
          </button>
        )}
        {item.kind === "text" && onEdit ? (
          <button
            type="button"
            class="icon-button"
            aria-label="編集"
            title="編集"
            onClick={startEdit}
            disabled={disabled}
          >
            <EditIcon />
          </button>
        ) : null}
        {onDelete ? (
          <button
            type="button"
            class="icon-button"
            aria-label="削除"
            title="削除"
            onClick={() => onDelete(item)}
            disabled={disabled}
          >
            <DeleteIcon />
          </button>
        ) : null}
      </fieldset>
      {item.kind === "text" && markdown !== null ? (
        // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードではリンク自体を押せる（click イベントが来る）
        // biome-ignore lint/a11y/noStaticElementInteractions: リンクのクリックをシステムのブラウザで開くためだけに奪う
        <div
          class={collapsible && !open ? "item-markdown collapsed" : "item-markdown"}
          data-testid="item-markdown"
          onClick={onMarkdownClick}
          // DOMPurify を通した HTML。dangerouslySetInnerHTML を使うのはここだけ（design.md 9 章）
          // biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown で無害にしてある
          dangerouslySetInnerHTML={{ __html: markdown }}
        />
      ) : item.kind === "text" ? (
        <div
          class={collapsible && !open ? "item-body collapsed" : "item-body"}
          data-testid="item-body"
        >
          {shown}
        </div>
      ) : (
        <img class="item-image" src={loadedSrc} alt="画像" loading="lazy" />
      )}
      <div class="item-footer">
        <span class="remaining">
          {ratio === null ? null : (
            <span
              class="remaining-pie"
              data-testid="remaining-pie"
              aria-hidden="true"
              style={{ "--remaining": String(ratio) }}
            />
          )}
          {remainingLabel(item, now)}
        </span>
        {collapsible ? (
          <button type="button" class="link" onClick={() => setOpen(!open)}>
            {open ? "閉じる" : "全文を見る"}
          </button>
        ) : null}
      </div>
    </li>
  );
}
