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
  /** つないでいるサーバーの版がアプリと合うか（T-108）。 */
  updateNeed?(): Promise<UpdateNeed>;
};

/** Rust の setup::UpdateNeed と合わせる。 */
export type UpdateNeed = "none" | "update" | "manual" | "app";

type Props = {
  server: ServerBridge;
  /** 公開の画面。終わったら、公開したアドレスで呼ぶ（T-105）。 */
  publish: (done: (address: string) => void, cancel: () => void) => ComponentChildren;
  /** メモの画面。つなぐサーバーを変えるときは changeServer を呼ぶ（AC-15-12）。 */
  board: (address: string, changeServer: () => void) => ComponentChildren;
  /** 更新の画面（T-108）。終わったら、更新したアドレスで呼ぶ。 */
  update?: (done: (address: string) => void, cancel: () => void) => ComponentChildren;
};

type Screen =
  | { name: "checking" }
  | { name: "choose" }
  | { name: "publish" }
  | { name: "board"; address: string }
  | { name: "update"; address: string };

/** デスクトップの入口。つなぐサーバーが決まっていなければ、先に決めさせる（AC-15-1）。 */
export function DesktopRoot({ server, publish, board, update }: Props) {
  const [screen, setScreen] = useState<Screen>({ name: "checking" });
  const [need, setNeed] = useState<UpdateNeed>("none");
  const boardAddress = screen.name === "board" ? screen.address : null;

  // メモの画面を開くたびに、サーバーの版を確かめる（T-108）
  useEffect(() => {
    if (!boardAddress || !server.updateNeed) return;
    let active = true;
    void server.updateNeed().then(
      (next) => {
        if (active) setNeed(next);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [boardAddress, server]);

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
      return (
        <>
          <UpdateNotice
            need={need}
            onUpdate={() => setScreen({ name: "update", address: screen.address })}
          />
          {board(screen.address, changeServer)}
        </>
      );
    case "update": {
      const back = screen.address;
      return (
        <>
          {update?.(
            (address) => {
              setNeed("none");
              open(address);
            },
            () => open(back),
          )}
        </>
      );
    }
  }
}

/** サーバーとアプリの版が合わないときの知らせ（T-108、design.md 15 章「Worker の更新」）。 */
function UpdateNotice({ need, onUpdate }: { need: UpdateNeed; onUpdate: () => void }) {
  switch (need) {
    case "none":
      return null;
    case "update":
      return (
        <div class="update-notice" role="status">
          <p>サーバーの版がアプリと合いません</p>
          <button type="button" onClick={onUpdate}>
            サーバーを更新する
          </button>
        </div>
      );
    case "manual":
      return (
        <div class="update-notice" role="status">
          <p>
            サーバーの版がアプリと合いません。サーバーを公開したリポジトリで `pnpm run deploy`
            を動かして更新してください
          </p>
        </div>
      );
    case "app":
      return (
        <div class="update-notice" role="status">
          <p>サーバーのほうが新しい版です。アプリを新しい版にしてください</p>
        </div>
      );
  }
}
