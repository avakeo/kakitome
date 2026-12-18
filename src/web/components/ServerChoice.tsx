import { useState } from "preact/hooks";

type Props = {
  /** 公開済みのサーバーにつなぐ。確かめたアドレスを返す。断られたら理由で投げる（AC-15-10）。 */
  connect: (address: string) => Promise<string>;
  onPublish: () => void;
  onConnected: (address: string) => void;
};

/** つなぐサーバーが決まっていないときの画面（AC-15-1）。 */
export function ServerChoice({ connect, onPublish, onConnected }: Props) {
  const [asking, setAsking] = useState(false);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onConnected(await connect(address.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="login">
      <h1>kakitome</h1>
      {asking ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label>
            サーバーのアドレス
            <input
              type="url"
              autocomplete="off"
              placeholder="https://kakitome.<サブドメイン>.workers.dev"
              value={address}
              onInput={(event) => setAddress(event.currentTarget.value)}
            />
          </label>
          <button type="submit" disabled={busy || address.trim() === ""}>
            つなぐ
          </button>
          <button type="button" class="link" onClick={() => setAsking(false)}>
            戻る
          </button>
        </form>
      ) : (
        <>
          <button type="button" onClick={onPublish}>
            Cloudflare に公開する
          </button>
          <button type="button" class="link" onClick={() => setAsking(true)}>
            公開済みのサーバーにつなぐ
          </button>
        </>
      )}
      {error ? (
        <p class="error" role="alert">
          {error}
        </p>
      ) : null}
    </main>
  );
}
