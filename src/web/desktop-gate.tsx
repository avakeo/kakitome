import { useCallback, useEffect, useState } from "preact/hooks";
import { App, type AppProps } from "./App";

type Props = {
  /** ログインしているか（Rust からアクセストークンを取れるか）。 */
  checkLogin: () => Promise<boolean>;
  /** ブラウザでログインする。終わるまで待つ。失敗したら理由で投げる（AC-14-7）。 */
  login: () => Promise<void>;
  app: AppProps;
};

type Screen = "checking" | "login" | "app";

/**
 * デスクトップの入口。ログインしていなければ、窓の中でパスキーを出す代わりに
 * 「ブラウザでログイン」を出す（AC-14-7）。401 で切れたら、ここに戻る。
 */
export function DesktopGate({ checkLogin, login, app }: Props) {
  const [screen, setScreen] = useState<Screen>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => {
    setScreen("checking");
    setScreen((await checkLogin()) ? "app" : "login");
  }, [checkLogin]);

  useEffect(() => {
    void check();
  }, [check]);

  const startLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      await login();
      setScreen("app");
    } catch (cause) {
      // 時間切れや失敗のときは、理由を出してボタンに戻す（AC-14-7）
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  if (screen === "checking") return <main class="center">確かめています</main>;

  if (screen === "login") {
    return (
      <main class="login">
        <h1>kakitome</h1>
        {busy ? <p>ブラウザでログインを続けてください</p> : null}
        <button type="button" disabled={busy} onClick={() => void startLogin()}>
          ブラウザでログイン
        </button>
        {error ? (
          <p class="error" role="alert">
            {error}
          </p>
        ) : null}
      </main>
    );
  }

  return (
    <App
      {...app}
      onUnauthorized={() => {
        setError(null);
        setScreen("login");
      }}
    />
  );
}
