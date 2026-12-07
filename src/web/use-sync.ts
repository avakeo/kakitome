import { useEffect, useState } from "preact/hooks";
import type { Sync, SyncState } from "./sync";

/**
 * Sync の状態を画面に渡す。表示中だけ同期し、裏に回ったら止める（AC-7-3、AC-7-4、AC-10-2）。
 */
export function useSync(sync: Sync): SyncState {
  const [state, setState] = useState(sync.state);

  useEffect(() => {
    const unsubscribe = sync.subscribe(() => setState(sync.state));
    const onVisibility = () => {
      if (document.visibilityState === "visible") void sync.show();
      else sync.hide();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") void sync.start();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      sync.hide();
      unsubscribe();
    };
  }, [sync]);

  return state;
}
