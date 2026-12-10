import { useEffect, useState } from "preact/hooks";
import type { Sync, SyncState } from "./sync";

/** 画面が表示されているか。ブラウザはタブ、デスクトップは窓の表示で切り替える（T-95）。 */
export type Visibility = {
  isVisible(): boolean;
  subscribe(listener: (visible: boolean) => void): () => void;
};

/** ブラウザのタブの表示。 */
export const browserVisibility: Visibility = {
  isVisible: () => document.visibilityState === "visible",
  subscribe(listener) {
    const onVisibility = () => listener(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  },
};

/**
 * Sync の状態を画面に渡す。表示中だけ同期し、裏に回ったら止める
 * （AC-7-3、AC-7-4、AC-10-2、AC-14-6、AC-14-13）。
 */
export function useSync(sync: Sync, visibility: Visibility = browserVisibility): SyncState {
  const [state, setState] = useState(sync.state);

  useEffect(() => {
    const unsubscribe = sync.subscribe(() => setState(sync.state));
    const stop = visibility.subscribe((visible) => {
      if (visible) void sync.show();
      else sync.hide();
    });
    if (visibility.isVisible()) void sync.start();
    return () => {
      stop();
      sync.hide();
      unsubscribe();
    };
  }, [sync, visibility]);

  return state;
}
