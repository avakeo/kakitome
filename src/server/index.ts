import { Hono } from "hono";
import { API_VERSION } from "../domain/version";
import { accountRoutes } from "./account-routes";
import { appRoutes } from "./app-routes";
import { type AppEnv, requireSession } from "./auth";
import { authRoutes } from "./auth-routes";
import { requireConfigured } from "./configured";
import { cors } from "./cors";
import { imageRoutes } from "./image-routes";
import { itemRoutes } from "./item-routes";
import { limitAuth } from "./rate-limit";
import { checkOrigin, securityHeaders } from "./security";
import { sendKeyRoutes, sendRoutes } from "./send-routes";
import { wsRoutes } from "./ws-routes";

export { Board } from "../board/Board";

const app = new Hono<AppEnv>();

app.use("*", securityHeaders);
app.use("*", requireConfigured);
app.use("/api/auth/*", limitAuth);
app.use("/api/*", cors);
app.use("/api/*", checkOrigin);
app.use("/api/*", requireSession);
app.get("/api/health", (c) => c.json({ ok: true, app: "kakitome", api: API_VERSION }));
app.get("/api/session", (c) => c.json(c.get("session")));
app.route("/api/auth", authRoutes);
app.route("/api/app", appRoutes);
app.route("/api", accountRoutes);
app.route("/api", imageRoutes);
app.route("/api", itemRoutes);
app.route("/api", sendRoutes);
app.route("/api", sendKeyRoutes);
app.route("/api", wsRoutes);

export default app;
