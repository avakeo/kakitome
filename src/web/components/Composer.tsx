import { useState } from "preact/hooks";
import type { Lifetime } from "../../domain/lifetime";
import { isBlank } from "../../domain/validation";
import { type EnterMode, isSubmitKey } from "../enter-mode";

export type AddResult = { ok: true } | { ok: false; message: string };

type Props = {
  onAdd: (body: string, lifetime: Lifetime | undefined) => Promise<AddResult>;
  /** つながっていないときは押せない（AC-9-3）。 */
  disabled: boolean;
  /** 画像ボタンでファイルを選んだとき（AC-3-3）。 */
  onImages?: (files: File[], lifetime: Lifetime | undefined) => void;
  /** Enter の動き（AC-2-2、AC-12-6）。 */
  enterMode?: EnterMode;
};

/** ファイルを選ぶ画面で出す形式（AC-3-3、AC-3-4）。 */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

const LIFETIME_OPTIONS: readonly [Lifetime | "", string][] = [
  ["", "既定の寿命"],
  ["10m", "10 分"],
  ["1h", "1 時間"],
  ["24h", "24 時間"],
  ["once", "1 回コピーで消える"],
];

/** テキストの入力欄と追加ボタン（AC-2-1〜AC-2-5、AC-6-1）。 */
export function Composer({ onAdd, disabled, onImages, enterMode = "submit" }: Props) {
  const [body, setBody] = useState("");
  const [lifetime, setLifetime] = useState<Lifetime | "">("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const blocked = disabled || sending || isBlank(body);

  const submit = async () => {
    if (blocked) return;
    setSending(true);
    setError(null);
    const result = await onAdd(body, lifetime === "" ? undefined : lifetime);
    setSending(false);
    if (result.ok) setBody("");
    else setError(result.message);
  };

  return (
    <form
      class="composer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <textarea
        aria-label="書き留める"
        rows={3}
        value={body}
        onInput={(event) => setBody(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (isSubmitKey(event, enterMode)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div class="composer-actions">
        <select
          aria-label="寿命"
          value={lifetime}
          onChange={(event) => setLifetime(event.currentTarget.value as Lifetime | "")}
        >
          {LIFETIME_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {onImages ? (
          <label class={disabled ? "file-button disabled" : "file-button"}>
            画像
            <input
              type="file"
              aria-label="画像を選ぶ"
              accept={IMAGE_ACCEPT}
              multiple
              disabled={disabled}
              onChange={(event) => {
                const input = event.currentTarget;
                const files = Array.from(input.files ?? []);
                input.value = "";
                if (files.length > 0) onImages(files, lifetime === "" ? undefined : lifetime);
              }}
            />
          </label>
        ) : null}
        <button type="submit" disabled={blocked}>
          追加
        </button>
      </div>
      {error ? (
        <p class="error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
