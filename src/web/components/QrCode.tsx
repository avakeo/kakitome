import { useEffect, useState } from "preact/hooks";
import type { Qr } from "../qr";

/** QR コードの部品を、出すときに読み込む（AC-10-1）。 */
const loadQr = async (text: string): Promise<Qr> => (await import("../qr")).qrCode(text);

/** まわりに空ける余白（マスの数）。 */
const QUIET = 2;

type Props = {
  url: string;
  /** テストで差し替える。 */
  load?: (text: string) => Promise<Qr>;
};

/** PWA のアドレスの QR コード。スマホで読むと、そのアドレスが開く（AC-15-11）。 */
export function QrCode({ url, load = loadQr }: Props) {
  const [qr, setQr] = useState<Qr | null>(null);

  useEffect(() => {
    let active = true;
    void load(url).then((next) => {
      if (active) setQr(next);
    });
    return () => {
      active = false;
    };
  }, [url, load]);

  const box = qr ? qr.size + QUIET * 2 : 0;
  return (
    <figure class="qr">
      {qr ? (
        <svg
          role="img"
          aria-label={`${url} を開く QR コード`}
          viewBox={`${-QUIET} ${-QUIET} ${box} ${box}`}
          width="200"
          height="200"
          shape-rendering="crispEdges"
        >
          <rect x={-QUIET} y={-QUIET} width={box} height={box} fill="#fff" />
          <path d={qr.path} fill="#000" />
        </svg>
      ) : (
        <p>QR コードを作っています</p>
      )}
      <figcaption>
        <p>
          スマホのカメラで読むと、kakitome
          が開きます。パスキーでログインし、ホーム画面に追加してください
        </p>
        <p>{url}</p>
      </figcaption>
    </figure>
  );
}
