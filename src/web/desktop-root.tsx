import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { ServerChoice } from "./components/ServerChoice";

/** Rust の部分が持つ、つなぐサーバーのアドレス（design.md 15 章）。 */
export type ServerBridge = {
  /** 保存したアドレス。決まっていなければ null（AC-15-1）。 */
  address(): Promise<string | null>;
  /** 形と /api/health を確かめてから保存する。確かめたアドレスを返す（AC-15-10）。 */
  connect(address: string): Promise<string>;
  /** アドレスとログインの情報を消す（AC-15-12）。 */
  forget(): Promise<void>;
};

type Props = {
  server: ServerBridge;
  /** 公開の画面。終わったら、公開したアドレスで呼ぶ（T-105）。 */
  publish: (done: (address: string) => void, cancel: () => void) => ComponentChildren;
  /** メモの画面。つなぐサーバーを変えるときは changeServer を呼ぶ（AC-15-12）。 */
  board: (address: string, changeServer: () => void) => ComponentChildren;
};

type Screen =
  | { name: "checking" }
  | { name: "choose" }
  | { name: "publish" }
  | { name: "board"; address: string };

/** デスクトップの入口。つなぐサーバーが決まっていなければ、先に決めさせる（AC-15-1）。 */
export function DesktopRoot({ server, publish, board }: Props) {
  const [screen, setScreen] = useState<Screen>({ name: "checking" });

  useEffect(() => {
    void server.address().then((address) => {
      setScreen(address ? { name: "board", address } : { name: "choose" });
    });
  }, [server]);

  const changeServer = useCallback(() => {
    void server.forget().then(() => setScreen({ name: "choose" }));
  }, [server]);

  const open = (address: string) => setScreen({ name: "board", address });

  switch (screen.name) {
    case "checking":
      return <main class="center">確かめています</main>;
    case "choose":
      return (
        <ServerChoice
          connect={(address) => server.connect(address)}
          onPublish={() => setScreen({ name: "publish" })}
          onConnected={open}
        />
      );
    case "publish":
      return <>{publish(open, () => setScreen({ name: "choose" }))}</>;
    case "board":
      return <>{board(screen.address, changeServer)}</>;
  }
}
