import { formatBytes } from "./format";

/** サーバーが返す Problem Details（design.md 3 章）と、つながらなかったとき。 */
export type Problem = {
  status: number;
  type?: string;
  title?: string;
  limitBytes?: number;
  allowed?: string[];
};

/** Problem Details の type を見て、画面に出す文言を決める。 */
export function messageFor(problem: Problem): string {
  const limit = problem.limitBytes === undefined ? "" : formatBytes(problem.limitBytes);
  switch (problem.type) {
    case "network":
      return "送れませんでした。つながってから、もう一度試してください";
    case "text-too-large":
      return `テキストが上限（${limit}）を超えています`;
    case "image-too-large":
      return `画像が上限（${limit}）を超えています`;
    case "unsupported-image":
      return "PNG・JPEG・GIF・WebP の画像だけを追加できます";
    case "blank":
      return "空のテキストは保存できません";
    case "not-found":
      return "項目が見つかりません。ほかの端末で消えたかもしれません";
    case "restore-expired":
      return "元に戻せる時間を過ぎました";
    default:
      return `うまくいきませんでした（${problem.status}）`;
  }
}
