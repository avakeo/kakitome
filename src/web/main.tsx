import "./styles.css";
import { render } from "preact";
import { AppLogin } from "./components/AppLogin";
import { Gate } from "./Gate";
import { registerServiceWorker } from "./register-sw";
import { takeSetupToken } from "./setup-link";

const root = document.getElementById("app");
if (root) {
  // アプリのログインは、システムのブラウザで /app-login を開いて行う（T-93）
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/app-login") {
    render(<AppLogin query={window.location.search} />, root);
  } else if (import.meta.env.MODE === "desktop") {
    // デスクトップ用の画面は、必要なときだけ読み込む（T-95）
    void import("./desktop-main").then((module) => module.renderDesktop(root));
  } else {
    render(<Gate setupToken={takeSetupToken(window.location, window.history)} />, root);
    void registerServiceWorker(navigator, import.meta.env.PROD);
  }
}
