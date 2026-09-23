import { Hono } from "hono";
import { cors } from "hono/cors";
import { reconcileOrphanedRuns } from "./run/recovery.ts";
import { pruneSessionsOlderThan, backfillEventCleanup } from "./db/sessions.ts";
import { loadConfig } from "./config/load.ts";
import { authRoutes, bootstrapAuth } from "./routes/auth.ts";
import { requireAuth } from "./auth/middleware.ts";
import { sseRoutes } from "./routes/sse.ts";
import { chatRoutes } from "./routes/chat.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { skillsRoutes } from "./routes/skills.ts";
import { schedulerRoutes } from "./routes/scheduler.ts";
import { vaultRoutes } from "./routes/vault.ts";
import { execEnvRoutes } from "./routes/execEnv.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { toolsRoutes } from "./routes/tools.ts";
import { browserWsRoutes } from "./routes/browserWs.ts";
import { terminalWsRoutes } from "./routes/terminalWs.ts";
import { assembleTools } from "./tools/index.ts";
import { checkPermission } from "./permissions/tiers.ts";
import { startSchedulerTick, stopSchedulerTick } from "./scheduler/tick.ts";
import { startHeartbeat, stopHeartbeat } from "./scheduler/heartbeat.ts";
import { seedBuiltinSkillProposals } from "./skills/defaults.ts";
import { startEgressProxy } from "./sandbox/egressProxy.ts";
import { ensureExecImage, reconcileSandboxesOnBoot } from "./sandbox/manager.ts";
import { warmVaultCache } from "./vault/vault.ts";
import { ensureGeneratedSecrets } from "./config/secrets.ts";

// Must run before anything reads CORTEX_VAULT_PASSWORD (bootstrapAuth/warmVaultCache below) or
// EXEC_TOKEN (ensureExecImage/sandbox spawns) — generates and persists either that's missing from
// the environment so `.env` is optional, see config/secrets.ts.
await ensureGeneratedSecrets();

// db/client.ts runs its migrations as a module-load side effect (before this
// file's first import even finishes resolving) — no explicit call needed.
await bootstrapAuth();
const { reconciled } = reconcileOrphanedRuns();
if (reconciled.length) {
  console.log(`Reconciled ${reconciled.length} orphaned RUNNING session(s) to ERROR.`);
}

const cfg = await loadConfig();

// retention_days was previously unwired (data/cortex.db grew unbounded) — runs
// after the reconcile above so a legitimately RUNNING session isn't swept mid-reconcile.
const retentionDays = cfg.sessions?.retention_days;
if (retentionDays && retentionDays > 0) {
  const pruned = await pruneSessionsOlderThan(retentionDays);
  if (pruned) console.log(`Pruned ${pruned} session(s) older than ${retentionDays} days.`);
}

const { deltasDeleted, ftsOrphansDeleted } = backfillEventCleanup();
if (deltasDeleted || ftsOrphansDeleted) {
  console.log(
    `Backfill: removed ${deltasDeleted} stale assistant.delta row(s), ${ftsOrphansDeleted} orphaned events_fts row(s).`
  );
}

await seedBuiltinSkillProposals();

// The sandbox's only route to the network (see sandbox/egressProxy.ts) — must be listening
// before any session's first workspace_exec call, or that sandbox's egress has nowhere to go.
startEgressProxy(8105);

// Sweep any sandbox containers left running from a previous `app` process (crash, redeploy) —
// mirrors reconcileOrphanedRuns above, but for sandbox containers instead of session status.
await reconcileSandboxesOnBoot();

// Kicked off, not awaited: a real image build can take minutes on first boot and nothing about
// serving HTTP depends on it. ensureSandbox() awaits this same (memoized) promise before spawning
// a container, so the first session that needs a shell waits on a build already in flight instead
// of failing on a missing image, while every later boot's near-instant `image inspect` hit means
// this resolves immediately. Logged here so a build failure surfaces at boot instead of silently
// waiting for the first session to rediscover it.
ensureExecImage().catch((err) => console.error("Failed to build the exec sandbox image at boot:", err));

// Must be warm before any run can produce a durable event — db/events.ts's appendEvent scrubs
// against vaultCacheSnapshot(), which reads empty until this has loaded once. Caught rather than
// left to crash boot: a missing CORTEX_VAULT_PASSWORD (e.g. a vault-less dev/test environment)
// would otherwise fail startup entirely over a feature that degrades, not breaks, without it —
// an unwarmed cache just means scrubbing is a no-op until the vault is actually configured.
try {
  await warmVaultCache();
} catch (err) {
  console.error("Failed to warm vault cache at boot — secret scrubbing will no-op until it succeeds:", err);
}

// Scheduler/heartbeat were previously defined but never started. Tools are
// re-resolved per tick/beat (not once at boot) so a newly-approved skill or
// MCP server reaches scheduled runs immediately; schedule.enabled gates both.
if (cfg.schedule?.enabled !== false) {
  const getTools = async () => (await assembleTools()).tools;
  const intervalMs = (cfg.agent?.loop_interval_seconds ?? 5) * 1000;
  startSchedulerTick({ tools: getTools, checkPermission }, intervalMs);
  startHeartbeat({ tools: getTools, checkPermission }, intervalMs);
}

// stopSchedulerTick/stopHeartbeat existed with nothing calling either — a SIGKILL (Docker's
// eventual fallback after SIGTERM, or a laptop losing power) never reaches this anyway, and
// recovering from that is what boot-time reconciliation above is actually for, not graceful
// shutdown. But a plain SIGTERM/Ctrl-C (docker stop, a local dev restart) previously left both
// intervals as the only thing keeping the process alive after Bun.serve's own listener closes —
// clearing them lets the process exit immediately on a clean stop instead of lingering.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stopSchedulerTick();
    stopHeartbeat();
    process.exit(0);
  });
}

// Everything except the two login routes requires a valid session cookie —
// deny by default, allowlist the exception. c.req.path reflects the full
// incoming URL (Hono doesn't strip the /api mount prefix from it), so these
// paths need the prefix too.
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
  .route("/", execEnvRoutes)
  .route("/", mcpRoutes)
  .route("/", toolsRoutes)
  .route("/", browserWsRoutes)
  .route("/", terminalWsRoutes);

const app = new Hono()
  .use("/*", cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }))
  .route("/api", api);

export type AppType = typeof app;
export default app;
