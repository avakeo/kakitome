import { cleanup } from "@testing-library/preact";
import { afterEach } from "vitest";

// globals を使わないので、テストごとの後片付けを自分で登録する
afterEach(() => {
  cleanup();
});
