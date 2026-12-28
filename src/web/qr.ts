// スマホへのつなぎ込みの QR コード（design.md 15 章、AC-15-11）。
// uqr は最初の読み込みに入れないよう、ここだけで読み、ここは import() でだけ読む（AC-10-1）。
import { encode } from "uqr";

export type Qr = { size: number; path: string };

/** 黒いマスを、SVG の 1 つのパスの四角にする。style 属性を使わないので、CSP で止められない。 */
export function matrixToPath(data: boolean[][]): string {
  let path = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    });
  });
  return path;
}

/** アドレスの QR コード。 */
export async function qrCode(text: string): Promise<Qr> {
  const { size, data } = encode(text, { border: 0, ecc: "M" });
  return { size, path: matrixToPath(data) };
}
