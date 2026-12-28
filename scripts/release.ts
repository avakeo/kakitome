// デスクトップアプリのリリースの前の確認（T-98、design.md 14 章「ビルドと配り方」）。

/** 更新を取りに行く先。GitHub Releases の最新の版に、tauri-action が latest.json を置く。 */
export const UPDATE_ENDPOINT =
  "https://github.com/avakeo/kakitome/releases/latest/download/latest.json";

type TauriConf = {
  version?: string;
  plugins?: { updater?: { pubkey?: string } };
};

function cargoVersion(cargoToml: string): string {
  return /^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms.exec(cargoToml)?.[1] ?? "";
}

/** タグ、tauri.conf.json、Cargo.toml を比べ、リリースできない理由を返す。 */
export function releaseProblems(tag: string, conf: TauriConf, cargoToml: string): string[] {
  const problems: string[] = [];
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  if (!version) {
    problems.push("タグは v と版（例: v0.2.0）にしてください");
  } else {
    if (conf.version !== version) {
      problems.push(`タグ ${tag} と tauri.conf.json の版 ${conf.version} が違います`);
    }
    const cargo = cargoVersion(cargoToml);
    if (cargo !== version) problems.push(`タグ ${tag} と Cargo.toml の版 ${cargo} が違います`);
  }
  if (!conf.plugins?.updater?.pubkey) {
    problems.push(
      "tauri.conf.json の plugins.updater.pubkey に、更新の署名の公開鍵を入れてください",
    );
  }
  return problems;
}
