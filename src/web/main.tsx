import "./styles.css";
import { render } from "preact";
import { AppLogin } from "./components/AppLogin";
import { Gate } from "./Gate";
import { registerServiceWorker } from "./register-sw";

const root = document.getElementById("app");
if (root) {
  // アプリのログインは、システムのブラウザで /app-login を開いて行う（T-93）
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/app-login") render(<AppLogin query={window.location.search} />, root);
  else render(<Gate />, root);
}

void registerServiceWorker(navigator, import.meta.env.PROD);
