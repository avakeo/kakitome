import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { LIFETIME_CHOICES, type Lifetime } from "../../domain/lifetime";
import {
  IMAGE_LIMIT_RANGE,
  KIB,
  MIB,
  type SettingsError,
  TEXT_LIMIT_RANGE,
  validateSettings,
} from "../../domain/validation";
import type { Account, PasskeyView, SessionView } from "../account";
import type { ApiResult } from "../api";
import { authMessage } from "../auth";
import type { Autostart } from "../autostart";
import {
  type DesktopSettings,
  type DesktopSettingsStore,
  formatShortcut,
  SAME_SHORTCUT_MESSAGE,
  shortcutFromKey,
} from "../desktop-settings";
import { ENTER_MODES, type EnterMode } from "../enter-mode";
import { formatDateTime } from "../format";
import { SLOT_COUNT } from "../slots";
import { RecoveryCodes } from "./RecoveryCodes";
import { SendKeys } from "./SendKeys";

type Props = {
  account: Account;
  onClose: () => void;
  onLoggedOut: () => void;
  /** この端末の Enter の動き。サーバーには置かない（AC-12-6）。 */
  enterMode: EnterMode;
  onEnterModeChange: (mode: EnterMode) => void;
  /** 送信用の鍵をコピーする。渡さなければブラウザのクリップボードを使う。 */
  copyText?: ((text: string) => Promise<void>) | undefined;
  /** デスクトップだけ。自動起動の切り替え（AC-14-12）。 */
  autostart?: Autostart | undefined;
  /** デスクトップだけ。パスキーの追加と削除は、ブラウザで設定を開いて行う（AC-14-4）。 */
  onOpenPasskeyInBrowser?: (() => void) | undefined;
  /** デスクトップだけ。つないでいるサーバーと、変えるボタン（AC-15-12）。 */
  server?:
    | { address: string; onChange: () => void; qr?: (() => ComponentChildren) | undefined }
    | undefined;
  /** デスクトップだけ。送る先のスロットとショートカットキー（AC-14-16、AC-14-19）。 */
  desktopSettings?: DesktopSettingsStore | undefined;
};

const LIFETIMES = LIFETIME_CHOICES;

/** 範囲の外の値を入れたときの文言（AC-12-4）。 */
function rangeMessage(error: SettingsError): string {
  switch (error.field) {
    case "textLimitBytes":
      return `テキストの上限は ${TEXT_LIMIT_RANGE.min / KIB} KB〜${TEXT_LIMIT_RANGE.max / KIB} KB の整数で入れてください`;
    case "imageLimitBytes":
      return `画像の上限は ${IMAGE_LIMIT_RANGE.min / MIB} MB〜${IMAGE_LIMIT_RANGE.max / MIB} MB の整数で入れてください`;
    default:
      return "既定の寿命を選んでください";
  }
}

/** 設定の画面：上限、既定の寿命、パスキー、回復コード、ログイン中の端末（AC-12-1、AC-13-1）。 */
export function Settings({
  account,
  onClose,
  onLoggedOut,
  enterMode,
  onEnterModeChange,
  copyText = (text) => navigator.clipboard.writeText(text),
  autostart,
  onOpenPasskeyInBrowser,
  server,
  desktopSettings,
}: Props) {
  const [textKb, setTextKb] = useState("");
  const [imageMb, setImageMb] = useState("");
  const [lifetime, setLifetime] = useState<Lifetime>("24h");
  const [passkeys, setPasskeys] = useState<PasskeyView[]>([]);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [autostartOn, setAutostartOn] = useState<boolean | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [desktop, setDesktop] = useState<DesktopSettings | null>(null);
  const [desktopMessage, setDesktopMessage] = useState<string | null>(null);

  const loadPasskeys = async () => {
    const result = await account.listPasskeys();
    if (result.ok) setPasskeys(result.value);
  };
  const loadSessions = async () => {
    const result = await account.listSessions();
    if (result.ok) setSessions(result.value);
  };

  useEffect(() => {
    void account.getSettings().then((result) => {
      if (!result.ok) return;
      setTextKb(String(result.value.textLimitBytes / KIB));
      setImageMb(String(result.value.imageLimitBytes / MIB));
      setLifetime(result.value.defaultLifetime);
    });
    void loadPasskeys();
    void loadSessions();
    // account が変わらないかぎり、開いたときに 1 回だけ読む
  }, [account]);

  // 自動起動はいまの状態を出す。読めなければ、切り替えられないようにする（AC-14-12）
  useEffect(() => {
    if (!autostart) return;
    void autostart
      .isEnabled()
      .then(setAutostartOn)
      .catch(() => setAutostartOn(null));
  }, [autostart]);

  // 端末の設定はアプリ（Rust）から読む。サーバーには置かない（AC-14-16）
  useEffect(() => {
    if (!desktopSettings) return;
    void desktopSettings
      .load()
      .then(setDesktop)
      .catch(() => setDesktop(null));
  }, [desktopSettings]);

  /** 端末の設定を保存する。断られたら理由を出し、前の値のままにする（AC-14-19）。 */
  const saveDesktop = async (next: DesktopSettings) => {
    if (!desktopSettings) return;
    setDesktopMessage(null);
    if (next.toggleShortcut === next.sendShortcut) {
      setDesktopMessage(SAME_SHORTCUT_MESSAGE);
      return;
    }
    try {
      setDesktop(await desktopSettings.save(next));
    } catch (error) {
      setDesktopMessage(typeof error === "string" ? error : "設定を保存できませんでした");
    }
  };

  /** キーの欄で押したキーを、そのまま新しいキーにする。 */
  const captureShortcut = (field: "toggleShortcut" | "sendShortcut") => (event: KeyboardEvent) => {
    if (!desktopSettings || !desktop) return;
    // Tab で欄を移れるようにする
    if (event.key === "Tab") return;
    event.preventDefault();
    const shortcut = shortcutFromKey(event, desktopSettings.isMac);
    if (shortcut === null) return;
    void saveDesktop({ ...desktop, [field]: shortcut });
  };

  /**
   * 確かめ直しが要る操作。403 が返ったら、パスキーの確認を出してからもう一度送る。
   * 確認を取り消したら、操作をやめて理由を出す。
   */
  const withReauth = async <T,>(operation: () => Promise<ApiResult<T>>): Promise<T | null> => {
    setMessage(null);
    let result = await operation();
    if (!result.ok && result.problem.status === 403) {
      const reauth = await account.reauth();
      if (!reauth.ok) {
        setMessage(reauth.message);
        return null;
      }
      result = await operation();
    }
    if (!result.ok) {
      setMessage(authMessage(result.problem));
      return null;
    }
    return result.value;
  };

  const save = async () => {
    setMessage(null);
    const input = {
      textLimitBytes: Number(textKb) * KIB,
      imageLimitBytes: Number(imageMb) * MIB,
      defaultLifetime: lifetime,
    };
    const checked = validateSettings(input);
    if (!checked.ok) {
      setErrors(checked.errors.map(rangeMessage));
      return;
    }
    setErrors([]);
    const result = await account.putSettings(checked.value);
    setMessage(result.ok ? "保存しました" : authMessage(result.problem));
  };

  const logout = async () => {
    await account.logout();
    onLoggedOut();
  };

  if (codes !== null) {
    return (
      <main>
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      </main>
    );
  }

  return (
    <main class="settings">
      <div class="settings-head">
        <h1>設定</h1>
        <button type="button" onClick={onClose}>
          閉じる
        </button>
      </div>
      {message ? (
        <p class="notice" role="status">
          {message}
        </p>
      ) : null}

      <form
        class="settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label>
          テキストの上限（KB）
          <input
            type="number"
            inputMode="numeric"
            value={textKb}
            onInput={(e) => setTextKb(e.currentTarget.value)}
          />
        </label>
        <label>
          画像の上限（MB）
          <input
            type="number"
            inputMode="numeric"
            value={imageMb}
            onInput={(e) => setImageMb(e.currentTarget.value)}
          />
        </label>
        <label>
          既定の寿命
          <select value={lifetime} onChange={(e) => setLifetime(e.currentTarget.value as Lifetime)}>
            {LIFETIMES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {errors.map((error) => (
          <p key={error} class="error" role="alert">
            {error}
          </p>
        ))}
        <button type="submit">設定を保存</button>
      </form>

      <section class="settings-form">
        <h2>この端末</h2>
        <label>
          Enter キー
          <select
            value={enterMode}
            onChange={(e) => onEnterModeChange(e.currentTarget.value as EnterMode)}
          >
            {ENTER_MODES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {autostart ? (
          <label>
            <input
              type="checkbox"
              checked={autostartOn === true}
              disabled={autostartOn === null}
              onChange={(event) => {
                const next = event.currentTarget.checked;
                setAutostartOn(next);
                void autostart.setEnabled(next).catch(() => setAutostartOn(!next));
              }}
            />
            PC にログインしたときに自動で起動する
          </label>
        ) : null}
        {desktopSettings && desktop ? (
          <>
            <label>
              クリップボードを送る先
              <select
                value={String(desktop.sendSlot)}
                onChange={(event) =>
                  void saveDesktop({ ...desktop, sendSlot: Number(event.currentTarget.value) })
                }
              >
                {Array.from({ length: SLOT_COUNT }, (_, slot) => (
                  <option key={slot} value={String(slot)}>
                    スロット {slot + 1}
                  </option>
                ))}
              </select>
            </label>
            <label>
              窓を開け閉めするキー
              <input
                readOnly
                value={formatShortcut(desktop.toggleShortcut, desktopSettings.isMac)}
                onKeyDown={captureShortcut("toggleShortcut")}
              />
            </label>
            <label>
              クリップボードを送るキー
              <input
                readOnly
                value={formatShortcut(desktop.sendShortcut, desktopSettings.isMac)}
                onKeyDown={captureShortcut("sendShortcut")}
              />
            </label>
            <p class="hint">キーの欄を選んでから、新しいキーを押してください</p>
            {desktopMessage ? (
              <p class="error" role="alert">
                {desktopMessage}
              </p>
            ) : null}
          </>
        ) : null}
      </section>

      {server ? (
        <section>
          <h2>サーバー</h2>
          <p>{server.address}</p>
          {server.qr ? (
            showQr ? (
              server.qr()
            ) : (
              <button type="button" onClick={() => setShowQr(true)}>
                スマホで使う
              </button>
            )
          ) : null}
          <button type="button" onClick={server.onChange}>
            つなぐサーバーを変える
          </button>
        </section>
      ) : null}

      <section>
        <h2>パスキー</h2>
        <ul class="rows" aria-label="パスキー">
          {passkeys.map((passkey) => (
            <li key={passkey.id}>
              <span>{passkey.label || "名前のないパスキー"}</span>
              <span class="meta">
                登録 {formatDateTime(passkey.createdAt)}
                {passkey.lastUsedAt === null
                  ? ""
                  : ` ・ 最後に使った ${formatDateTime(passkey.lastUsedAt)}`}
              </span>
              {onOpenPasskeyInBrowser ? null : (
                <button
                  type="button"
                  aria-label={`${passkey.label || "名前のないパスキー"} を消す`}
                  onClick={async () => {
                    if ((await withReauth(() => account.deletePasskey(passkey.id))) !== null)
                      void loadPasskeys();
                  }}
                >
                  消す
                </button>
              )}
            </li>
          ))}
        </ul>
        {onOpenPasskeyInBrowser ? (
          <button type="button" onClick={onOpenPasskeyInBrowser}>
            ブラウザで設定を開く
          </button>
        ) : (
          <button
            type="button"
            onClick={async () => {
              if ((await withReauth(() => account.addPasskey())) !== null) void loadPasskeys();
            }}
          >
            パスキーを足す
          </button>
        )}
      </section>

      <section>
        <h2>回復コード</h2>
        <button
          type="button"
          onClick={async () => {
            const result = await withReauth(() => account.regenerateRecoveryCodes());
            if (result !== null) setCodes(result.recoveryCodes);
          }}
        >
          回復コードを作り直す
        </button>
      </section>

      <SendKeys account={account} withReauth={withReauth} copyText={copyText} />

      <section>
        <h2>ログイン中の端末</h2>
        <ul class="rows" aria-label="ログイン中の端末">
          {sessions.map((session) => (
            <li key={session.id}>
              <span>
                {session.label || "不明な端末"}
                {session.current ? <strong class="current">この端末</strong> : null}
              </span>
              <span class="meta">
                ログイン {formatDateTime(session.createdAt)} ・ 最後に使った{" "}
                {formatDateTime(session.lastUsedAt)}
              </span>
              {session.current ? null : (
                <button
                  type="button"
                  aria-label={`${session.label || "不明な端末"} を無効にする`}
                  onClick={async () => {
                    if ((await withReauth(() => account.revokeSession(session.id))) !== null)
                      void loadSessions();
                  }}
                >
                  無効にする
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <button type="button" onClick={() => void logout()}>
        ログアウト
      </button>
    </main>
  );
}
