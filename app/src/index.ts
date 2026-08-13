import { Hono } from "hono";
import { cors } from "hono/cors";
import { migrate } from "./db/client.ts";
import { reconcileOrphanedRuns } from "./run/recovery.ts";
import { authRoutes, bootstrapAuth } from "./routes/auth.ts";
import { requireAuth } from "./auth/middleware.ts";
import { sseRoutes } from "./routes/sse.ts";
import { chatRoutes } from "./routes/chat.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { skillsRoutes } from "./routes/skills.ts";
import { schedulerRoutes } from "./routes/scheduler.ts";
import { vaultRoutes } from "./routes/vault.ts";

migrate();
await bootstrapAuth();
const { reconciled } = reconcileOrphanedRuns();
if (reconciled.length) {
  console.log(`Reconciled ${reconciled.length} orphaned RUNNING session(s) to ERROR.`);
}

// Everything except the two routes needed to actually log in requires a
// valid session cookie — deny by default, allowlist the exception, not the
// other way around. This includes the SSE stream (it leaks conversation
// content) since browsers attach cookies to same-site EventSource/fetch
// requests automatically.
// c.req.path reflects the full incoming URL, not the path relative to the
// /api mount below — Hono only strips the mount prefix for route matching,
// not for c.req.path — so these need the prefix too.
const PUBLIC_PATHS = new Set(["/api/auth/status", "/api/auth/login"]);

// Mounted under /api (see below) so a reverse proxy (Caddy in front of
// `web`'s static build) can route unambiguously by path prefix — several
// backend route prefixes (/skills, /vault) collide with frontend SPA route
// names, so "proxy anything not a static file" would sometimes proxy a page
// load into a JSON API response instead of the app shell.
const api = new Hono()
  .use("/*", (c, next) => (PUBLIC_PATHS.has(c.req.path) ? next() : requireAuth(c, next)))
  .route("/", authRoutes)
  .route("/", sseRoutes)
  .route("/", chatRoutes)
  .route("/", settingsRoutes)
  .route("/", skillsRoutes)
  .route("/", schedulerRoutes)
  .route("/", vaultRoutes);

const app = new Hono()
  .use("/*", cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }))
  .route("/api", api);

export type AppType = typeof app;
export default app;
