import { useCallback, useEffect, useState } from "preact/hooks";
import { App, type AppProps } from "./App";
import { type Auth, browserAuth } from "./auth";
import { Login } from "./components/Login";
import { RecoveryCodes } from "./components/RecoveryCodes";

type Props = {
  auth?: Auth;
  app?: AppProps;
  /** デスクトップアプリが公開のあとで渡した設定トークン（AC-15-6）。 */
  setupToken?: string | null;
};

type Screen =
  | { name: "checking" }
  | { name: "error" }
  | { name: "login" }
  | { name: "codes"; codes: string[] }
  | { name: "app" };

/** ログインしているかを確かめ、ログイン画面かメモの画面を出す（AC-8-1）。 */
export function Gate({ auth = browserAuth, app = {}, setupToken = null }: Props) {
  const [screen, setScreen] = useState<Screen>({ name: "checking" });

  const check = useCallback(async () => {
    setScreen({ name: "checking" });
    const state = await auth.session();
    const next: Record<typeof state, Screen> = {
      in: { name: "app" },
      out: { name: "login" },
      error: { name: "error" },
    };
    setScreen(next[state]);
  }, [auth]);

  useEffect(() => {
    void check();
  }, [check]);

  switch (screen.name) {
    case "checking":
      return <main class="center">確かめています</main>;
    case "error":
      return (
        <main class="center">
          <p role="alert">サーバーにつながりませんでした</p>
          <button type="button" onClick={() => void check()}>
            もう一度
          </button>
        </main>
      );
    case "login":
      return (
        <Login
          auth={auth}
          setupToken={setupToken}
          onLoggedIn={() => setScreen({ name: "app" })}
          onRegistered={(codes) => setScreen({ name: "codes", codes })}
        />
      );
    case "codes":
      // 回復コードは、この画面を閉じたら state から消え、二度と出さない（AC-8-10）
      return (
        <main>
          <RecoveryCodes codes={screen.codes} onDone={() => setScreen({ name: "app" })} />
        </main>
      );
    case "app":
      return <App {...app} onUnauthorized={() => setScreen({ name: "login" })} />;
  }
}
