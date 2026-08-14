import { Hono } from "hono";
import { cors } from "hono/cors";
import { migrate } from "./db/client.ts";
import { reconcileOrphanedRuns } from "./run/recovery.ts";
import { pruneSessionsOlderThan } from "./db/sessions.ts";
import { loadConfig } from "./config/load.ts";
import { authRoutes, bootstrapAuth } from "./routes/auth.ts";
import { requireAuth } from "./auth/middleware.ts";
import { sseRoutes } from "./routes/sse.ts";
import { chatRoutes } from "./routes/chat.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { skillsRoutes } from "./routes/skills.ts";
import { schedulerRoutes } from "./routes/scheduler.ts";
import { vaultRoutes } from "./routes/vault.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { toolsRoutes } from "./routes/tools.ts";
import { browserWsRoutes } from "./routes/browserWs.ts";
import { assembleTools, filterToolsForMode } from "./tools/index.ts";
import { checkPermission } from "./permissions/modes.ts";
import { startSchedulerTick } from "./scheduler/tick.ts";
import { startHeartbeat } from "./scheduler/heartbeat.ts";

migrate();
await bootstrapAuth();
const { reconciled } = reconcileOrphanedRuns();
if (reconciled.length) {
  console.log(`Reconciled ${reconciled.length} orphaned RUNNING session(s) to ERROR.`);
}

const cfg = await loadConfig();

// [sessions] retention_days was a documented-but-unwired config key
// (data/cortex.db grew unbounded until this existed) — runs after the
// reconcile above so a session that was legitimately RUNNING across this
// restart is never swept mid-reconcile.
const retentionDays = cfg.sessions?.retention_days;
if (retentionDays && retentionDays > 0) {
  const pruned = pruneSessionsOlderThan(retentionDays);
  if (pruned) console.log(`Pruned ${pruned} session(s) older than ${retentionDays} days.`);
}

// Scheduler/heartbeat were previously defined but never started — no code
// path called them, so cron jobs and per-session heartbeats silently never
// fired. Re-resolve tools per tick/beat (not once at boot) so a newly-
// approved skill or newly-added MCP server reaches scheduled/heartbeat runs
// the same way it already reaches the next chat message. [schedule].enabled
// gates both — heartbeats ride the same tick loop's on/off switch as cron
// jobs, since both are "does autonomous background work fire at all."
if (cfg.schedule?.enabled !== false) {
  const getTools = async (mode: "basic" | "ask" | "dangerous") =>
    filterToolsForMode((await assembleTools()).tools, mode);
  const intervalMs = (cfg.agent?.loop_interval_seconds ?? 5) * 1000;
  startSchedulerTick({ tools: getTools, checkPermission }, intervalMs);
  startHeartbeat({ tools: getTools, checkPermission }, intervalMs);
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
  .route("/", vaultRoutes)
  .route("/", mcpRoutes)
  .route("/", toolsRoutes)
  .route("/", browserWsRoutes);

const app = new Hono()
  .use("/*", cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }))
  .route("/api", api);

export type AppType = typeof app;
export default app;
