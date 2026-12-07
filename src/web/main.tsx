import "./styles.css";
import { render } from "preact";
import { Gate } from "./Gate";
import { registerServiceWorker } from "./register-sw";

const root = document.getElementById("app");
if (root) {
  render(<Gate />, root);
}

void registerServiceWorker(navigator, import.meta.env.PROD);
