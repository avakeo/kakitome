import { Hono } from "hono";

export { Board } from "../board/Board";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));

export default app;
