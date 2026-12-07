import { Hono } from "hono";
import { type AppEnv, requireSession } from "./auth";

export { Board } from "../board/Board";

const app = new Hono<AppEnv>();

app.use("/api/*", requireSession);
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/session", (c) => c.json(c.get("session")));

export default app;
