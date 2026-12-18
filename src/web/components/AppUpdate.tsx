import { useEffect, useState } from "preact/hooks";

/** Rust の部分が持つ、アプリの更新（tauri-plugin-updater）。 */
export type AppUpdateBridge = {
  /** 新しい版があれば、その版。なければ null。 */
  check(): Promise<string | null>;
  /** 署名を確かめてから入れ、アプリを開き直す（AC-14-14）。 */
  install(): Promise<void>;
};

type State =
  | { name: "none" }
  | { name: "available"; version: string; error?: string }
  | { name: "installing"; version: string };

/** 新しい版があることを知らせ、押すと更新する（AC-14-14）。 */
export function AppUpdate({ bridge }: { bridge: AppUpdateBridge }) {
  const [state, setState] = useState<State>({ name: "none" });

  useEffect(() => {
    let active = true;
    // 確かめられないとき（オフラインなど）は、何も出さない
    void bridge.check().then(
      (version) => {
        if (active && version) setState({ name: "available", version });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [bridge]);

  if (state.name === "none") return null;

  const install = async (version: string) => {
    setState({ name: "installing", version });
    try {
      await bridge.install();
    } catch (cause) {
      setState({
        name: "available",
        version,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  return (
    <div class="update-notice" role="status">
      <p>{`kakitome の新しい版（${state.version}）があります`}</p>
      {state.name === "available" && state.error ? (
        <p class="error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={state.name === "installing"}
        onClick={() => void install(state.version)}
      >
        {state.name === "installing" ? "更新しています" : "更新して開き直す"}
      </button>
    </div>
  );
}
