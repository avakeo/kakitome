import { useState } from "preact/hooks";
import type { Auth, AuthResult } from "../auth";

type Props = {
  auth: Auth;
  /** あれば、最初の登録の画面に入れておく（AC-15-6）。 */
  setupToken?: string | null;
  onLoggedIn: () => void;
  onRegistered: (recoveryCodes: string[]) => void;
};

/** ログイン画面。パスキー、回復コード、最初の登録（AC-8-1、AC-8-6、AC-8-9）。 */
export function Login({ auth, setupToken = null, onLoggedIn, onRegistered }: Props) {
  const [mode, setMode] = useState<"passkey" | "recovery" | "setup">(
    setupToken ? "setup" : "passkey",
  );
  const [value, setValue] = useState(setupToken ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<AuthResult>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result.ok) onLoggedIn();
    else setError(result.message);
  };

  const switchTo = (next: typeof mode) => {
    setMode(next);
    setValue("");
    setError(null);
  };

  const setup = async () => {
    setBusy(true);
    setError(null);
    const result = await auth.setup(value.trim());
    setBusy(false);
    if (result.ok) onRegistered(result.recoveryCodes);
    else setError(result.message);
  };

  return (
    <main class="login">
      <h1>kakitome</h1>
      {mode === "passkey" ? (
        <button type="button" disabled={busy} onClick={() => void run(() => auth.login())}>
          パスキーでログイン
        </button>
      ) : null}
      {mode === "recovery" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => auth.recover(value.trim()));
          }}
        >
          <label>
            回復コード
            <input
              type="text"
              autocomplete="off"
              value={value}
              onInput={(event) => setValue(event.currentTarget.value)}
            />
          </label>
          <button type="submit" disabled={busy || value.trim() === ""}>
            入る
          </button>
        </form>
      ) : null}
      {mode === "setup" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void setup();
          }}
        >
          <label>
            設定トークン
            <input
              type="password"
              autocomplete="off"
              value={value}
              onInput={(event) => setValue(event.currentTarget.value)}
            />
          </label>
          <button type="submit" disabled={busy || value.trim() === ""}>
            パスキーを登録
          </button>
        </form>
      ) : null}
      {error ? (
        <p class="error" role="alert">
          {error}
        </p>
      ) : null}
      <nav class="login-modes">
        {mode !== "passkey" ? (
          <button type="button" class="link" onClick={() => switchTo("passkey")}>
            パスキーでログインする
          </button>
        ) : null}
        {mode !== "recovery" ? (
          <button type="button" class="link" onClick={() => switchTo("recovery")}>
            回復コードで入る
          </button>
        ) : null}
        {mode !== "setup" ? (
          <button type="button" class="link" onClick={() => switchTo("setup")}>
            最初の登録
          </button>
        ) : null}
      </nav>
    </main>
  );
}
