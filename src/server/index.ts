import { Hono } from "hono";
import { accountRoutes } from "./account-routes";
import { type AppEnv, requireSession } from "./auth";
import { authRoutes } from "./auth-routes";
import { imageRoutes } from "./image-routes";
import { itemRoutes } from "./item-routes";
import { checkOrigin, securityHeaders } from "./security";

export { Board } from "../board/Board";

const app = new Hono<AppEnv>();

app.use("*", securityHeaders);
app.use("/api/*", checkOrigin);
app.use("/api/*", requireSession);
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/session", (c) => c.json(c.get("session")));
app.route("/api/auth", authRoutes);
app.route("/api", accountRoutes);
app.route("/api", imageRoutes);
app.route("/api", itemRoutes);

export default app;
