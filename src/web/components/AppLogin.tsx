import { useState } from "preact/hooks";
import {
  type AppLoginParams,
  appLoginCallbackUrl,
  parseAppLoginQuery,
} from "../../domain/app-login";
import { type AppLoginAuthorize, browserAuthorizeAppLogin } from "../app-login";

export type { AppLoginAuthorize, AppLoginResult } from "../app-login";

type Props = {
  /** ブラウザの location.search。 */
  query: string;
  authorize?: AppLoginAuthorize;
  navigate?: (url: string) => void;
};

/** システムのブラウザで開く、アプリのログインと確かめ直しの画面（T-93、AC-14-7、AC-14-10）。 */
export function AppLogin({
  query,
  authorize = browserAuthorizeAppLogin,
  navigate = (url) => window.location.assign(url),
}: Props) {
  const parsed = parseAppLoginQuery(new URLSearchParams(query));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!parsed.ok) {
    return (
      <main class="login">
        <h1>kakitome</h1>
        <p class="error" role="alert">
          {parsed.error}
        </p>
      </main>
    );
  }

  const params: AppLoginParams = parsed.params;
  const reauth = params.purpose === "reauth";

  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await authorize(params);
    setBusy(false);
    if (result.ok) navigate(appLoginCallbackUrl(params, result.code, params.state));
    else setError(result.message);
  };

  return (
    <main class="login">
      <h1>kakitome</h1>
      <p>
        {reauth
          ? `kakitome アプリ（${params.device}）で、確かめ直しが要る操作の前にパスキーで確かめます`
          : `kakitome アプリ（${params.device}）にログインを許可します`}
      </p>
      <button type="button" disabled={busy} onClick={() => void run()}>
        {reauth ? "パスキーで確かめ直す" : "パスキーでログイン"}
      </button>
      {error ? (
        <p class="error" role="alert">
          {error}
        </p>
      ) : null}
    </main>
  );
}
