import { invoke } from "@tauri-apps/api/core";

/** 自動起動の設定（AC-14-12）。ブラウザでは使わない。 */
export type Autostart = {
  isEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
};

/** Rust の命令を通して、OS の自動起動を切り替える。 */
export const tauriAutostart: Autostart = {
  isEnabled: () => invoke<boolean>("autostart_enabled"),
  setEnabled: async (enabled) => {
    await invoke("set_autostart", { enabled });
  },
};
