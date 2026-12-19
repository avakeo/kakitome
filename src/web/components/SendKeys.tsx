import { useEffect, useState } from "preact/hooks";
import type { Account, SendKeyView } from "../account";
import type { ApiResult } from "../api";
import { formatDateTime } from "../format";
import { SLOT_COUNT } from "../slots";

type Props = {
  account: Account;
  /** 確かめ直しが要る操作を行う。断られたら理由を出して null を返す。 */
  withReauth: <T>(operation: () => Promise<ApiResult<T>>) => Promise<T | null>;
  copyText: (text: string) => Promise<void>;
};

/** 設定の画面の、送信用の鍵の作成、1 回だけの表示、一覧、無効化（AC-16-8、AC-16-11）。 */
export function SendKeys({ account, withReauth, copyText }: Props) {
  const [keys, setKeys] = useState<SendKeyView[]>([]);
  const [label, setLabel] = useState("");
  const [slot, setSlot] = useState(0);
  // 作ったばかりの鍵。この画面だけで持ち、保存しない
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = async () => {
    const result = await account.listSendKeys();
    if (result.ok) setKeys(result.value);
  };

  useEffect(() => {
    void load();
    // account が変わらないかぎり、開いたときに 1 回だけ読む
  }, [account]);

  const create = async () => {
    const created = await withReauth(() => account.createSendKey({ label: label.trim(), slot }));
    if (created === null) return;
    setToken(created.token);
    setCopied(null);
    setLabel("");
    void load();
  };

  const copy = async (text: string) => {
    try {
      await copyText(text);
      setCopied("コピーしました");
    } catch {
      setCopied("コピーできませんでした。鍵を選んでコピーしてください");
    }
  };

  return (
    <section>
      <h2>送信用の鍵</h2>
      <p class="hint">
        iPhone
        の「ショートカット」から送るための鍵です。この鍵でできるのは、メモを足すことだけです。90
        日使わないと無効になります。
      </p>
      <ul class="rows" aria-label="送信用の鍵">
        {keys.map((key) => (
          <li key={key.id}>
            <span>{key.label}</span>
            <span class="meta">
              スロット {key.slot + 1} ・ 作成 {formatDateTime(key.createdAt)} ・{" "}
              {key.lastUsedAt === null
                ? "まだ使っていない"
                : `最後に使った ${formatDateTime(key.lastUsedAt)}`}
            </span>
            <button
              type="button"
              aria-label={`${key.label} の鍵を無効にする`}
              onClick={async () => {
                if ((await withReauth(() => account.revokeSendKey(key.id))) !== null) void load();
              }}
            >
              無効にする
            </button>
          </li>
        ))}
      </ul>
      {token === null ? (
        <form
          class="settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label>
            鍵の名前
            <input
              value={label}
              maxLength={64}
              placeholder="iPhone"
              onInput={(event) => setLabel(event.currentTarget.value)}
            />
          </label>
          <label>
            鍵の送る先
            <select
              value={String(slot)}
              onChange={(event) => setSlot(Number(event.currentTarget.value))}
            >
              {Array.from({ length: SLOT_COUNT }, (_, value) => (
                <option key={value} value={String(value)}>
                  スロット {value + 1}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={label.trim() === ""}>
            鍵を作る
          </button>
        </form>
      ) : (
        <div class="settings-form">
          <p>この鍵は二度と表示されません。「ショートカット」に貼り付けてから閉じてください。</p>
          <code class="send-key">{token}</code>
          <button type="button" onClick={() => void copy(token)}>
            鍵をコピー
          </button>
          {copied ? <p role="status">{copied}</p> : null}
          <button type="button" onClick={() => setToken(null)}>
            鍵を保存しました
          </button>
        </div>
      )}
    </section>
  );
}
