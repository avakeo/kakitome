import "./styles.css";
import { render } from "preact";
import { Gate } from "./Gate";
import { registerServiceWorker } from "./register-sw";
import { applyStoredScale } from "./scale";

// 最初の描画の前に、その端末に保存した大きさを当てる（AC-12-7）。
// 100% で一度出てから変わることがないようにする。
applyStoredScale(localStorage, document.documentElement);

const root = document.getElementById("app");
if (root) {
  render(<Gate />, root);
}

void registerServiceWorker(navigator, import.meta.env.PROD);
