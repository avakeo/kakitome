import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

/** 公開の段階（Rust の setup::Stage と合わせる）。 */
export type SetupStage =
  | "login"
  | "account"
  | "subdomain"
  | "bucket"
  | "deploy"
  | "register"
  | "cleanup";

export type SetupAccount = { id: string; name: string };

/** Rust の部分が動かす公開の手順（design.md 15 章）。 */
export type PublishBridge = {
  /** 公開する。成功したら公開したアドレスを返す。止まったら理由で投げる。 */
  publish(): Promise<string>;
  onStage(listener: (stage: SetupStage) => void): () => void;
  /** アカウントが 2 つ以上のとき、選ばせるために呼ばれる（AC-15-3）。 */
  onAccounts(listener: (accounts: SetupAccount[]) => void): () => void;
  /** 選んだアカウント。やめたら null。 */
  chooseAccount(id: string | null): Promise<void>;
};

const STAGES: { stage: SetupStage; label: string }[] = [
  { stage: "login", label: "Cloudflare にログイン" },
  { stage: "account", label: "アカウントを確かめる" },
  { stage: "subdomain", label: "アドレスを決める" },
  { stage: "bucket", label: "画像の置き場所（R2）を作る" },
  { stage: "deploy", label: "サーバーを公開する" },
  { stage: "register", label: "最初の登録を開く" },
];

type Props = {
  bridge: PublishBridge;
  onDone: (address: string) => void;
  onCancel: () => void;
  /** 公開が終わった画面に足すもの（T-106 の QR コード）。 */
  doneExtra?: (address: string) => ComponentChildren;
  /** 更新では設定トークンを入れ直さず、最初の登録も開かない（T-108）。 */
  mode?: "publish" | "update";
};

const WORDS = {
  publish: {
    title: "Cloudflare に公開する",
    start: "Cloudflare にログインして公開する",
    done: "公開しました",
    next: "使い始める",
  },
  update: {
    title: "サーバーを更新する",
    start: "Cloudflare にログインして更新する",
    done: "更新しました",
    next: "メモに戻る",
  },
};

type Screen =
  | { name: "start" }
  | { name: "running" }
  | { name: "failed"; message: string }
  | { name: "done"; address: string };

/** 公開の画面（AC-15-2、AC-15-3、AC-15-8）。 */
export function Publish({ bridge, onDone, onCancel, doneExtra, mode = "publish" }: Props) {
  const words = WORDS[mode];
  const stages = mode === "update" ? STAGES.filter((s) => s.stage !== "register") : STAGES;
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [stage, setStage] = useState<SetupStage | null>(null);
  const [accounts, setAccounts] = useState<SetupAccount[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const offStage = bridge.onStage(setStage);
    const offAccounts = bridge.onAccounts((list) => {
      setChosen(null);
      setAccounts(list);
    });
    return () => {
      alive.current = false;
      offStage();
      offAccounts();
    };
  }, [bridge]);

  const start = async () => {
    setStage(null);
    setScreen({ name: "running" });
    try {
      const address = await bridge.publish();
      if (alive.current) setScreen({ name: "done", address });
    } catch (cause) {
      if (!alive.current) return;
      setAccounts(null);
      setScreen({
        name: "failed",
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  const answer = (id: string | null) => {
    setAccounts(null);
    void bridge.chooseAccount(id);
  };

  if (screen.name === "done") {
    return (
      <main class="login">
        <h1>{words.done}</h1>
        <p>{screen.address}</p>
        {mode === "publish" ? (
          <p>
            ブラウザで最初の登録の画面が開きます。パスキーを登録し、回復コードを保存してください
          </p>
        ) : null}
        {doneExtra?.(screen.address)}
        <button type="button" onClick={() => onDone(screen.address)}>
          {words.next}
        </button>
      </main>
    );
  }

  const current = stage ? stages.findIndex((s) => s.stage === stage) : -1;

  return (
    <main class="login">
      <h1>{words.title}</h1>
      {screen.name === "start" ? (
        <>
          {mode === "publish" ? (
            <p>
              あなたの Cloudflare のアカウントに、自分用の kakitome
              を公開します。無料の範囲で動きます。ブラウザで Cloudflare
              にログインして許可すると、あとはアプリが進めます
            </p>
          ) : (
            <p>
              サーバーの版がアプリと合いません。前に公開した Cloudflare
              のアカウントでログインすると、アプリと同じ版に更新します。メモと画像は残ります
            </p>
          )}
          <button type="button" onClick={() => void start()}>
            {words.start}
          </button>
        </>
      ) : null}
      {screen.name !== "start" ? (
        <ol class="stages" aria-label="公開の段階">
          {stages.map((s, index) => (
            <li
              key={s.stage}
              class={index < current ? "done" : undefined}
              aria-current={index === current && screen.name === "running" ? "step" : undefined}
            >
              {s.label}
            </li>
          ))}
        </ol>
      ) : null}
      {screen.name === "running" && stage === "login" ? (
        <p>ブラウザで Cloudflare にログインし、許可してください</p>
      ) : null}
      {screen.name === "running" && accounts ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (chosen) answer(chosen);
          }}
        >
          <fieldset>
            <legend>公開するアカウント</legend>
            {accounts.map((account) => (
              <label key={account.id}>
                <input
                  type="radio"
                  name="account"
                  value={account.id}
                  checked={chosen === account.id}
                  onChange={() => setChosen(account.id)}
                />
                {account.name}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={chosen === null}>
            このアカウントに公開する
          </button>
          <button type="button" class="link" onClick={() => answer(null)}>
            やめる
          </button>
        </form>
      ) : null}
      {screen.name === "failed" ? (
        <>
          <p class="error" role="alert">
            {screen.message}
          </p>
          <button type="button" onClick={() => void start()}>
            続ける
          </button>
        </>
      ) : null}
      {screen.name !== "running" ? (
        <button type="button" class="link" onClick={onCancel}>
          戻る
        </button>
      ) : null}
    </main>
  );
}
