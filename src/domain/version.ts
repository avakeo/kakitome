// サーバーの API の版。アプリと Worker で API が変わったら 1 つ増やす。
// アプリは /api/health の版を見て、合わなければ「サーバーを更新する」を出す（design.md 15 章）
export const API_VERSION = 1;
