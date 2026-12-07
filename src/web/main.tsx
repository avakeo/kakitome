import "./styles.css";
import { render } from "preact";
import { Gate } from "./Gate";

const root = document.getElementById("app");
if (root) {
  render(<Gate />, root);
}
