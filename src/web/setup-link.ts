// デスクトップアプリが公開のあとで開く、最初の登録のアドレス（https://<アドレス>/#setup-token=<トークン>）。
// # より後ろはサーバーに送られないので、Worker のログに残らない（design.md 15 章）

const PREFIX = "#setup-token=";

type Where = { hash: string; pathname: string; search: string };
type History = { replaceState: (data: unknown, unused: string, url: string) => void };

/** アドレスの設定トークンを取り出し、すぐにアドレスから消す。なければ null。 */
export function takeSetupToken(location: Where, history: History): string | null {
  if (!location.hash.startsWith(PREFIX)) return null;
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  const token = decodeURIComponent(location.hash.slice(PREFIX.length)).trim();
  return token === "" ? null : token;
}
