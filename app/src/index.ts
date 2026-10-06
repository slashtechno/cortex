import { migrateWorkspaceLayout } from "./sessionData/workspaceMigration.ts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { reconcileOrphanedRuns } from "./run/recovery.ts";
import { backfillEventCleanup } from "./db/sessions.ts";
import { pruneSessionsOlderThan } from "./sessions/lifecycle.ts";
import { loadConfig } from "./config/load.ts";
import { publicAuthRoutes, authedAuthRoutes, bootstrapAuth } from "./routes/auth.ts";
import { requireAuth } from "./auth/middleware.ts";
import { sseRoutes } from "./routes/sse.ts";
import { chatRoutes } from "./routes/chat.ts";
import { sessionFilesRoutes } from "./routes/sessionFiles.ts";
import { sessionRunRoutes } from "./routes/sessionRuns.ts";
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
import { startEgressProxy, EGRESS_PROXY_PORT } from "./sandbox/egressProxy.ts";
import { ensureExecImage, reconcileSandboxesOnBoot } from "./sandbox/manager.ts";
import { warmVaultCache } from "./vault/vault.ts";
import { ensureGeneratedSecrets } from "./config/secrets.ts";

// Generates and persists any secret missing from the environment, so `.env` is optional. Must run
// before anything reads CORTEX_VAULT_PASSWORD or EXEC_TOKEN.
await ensureGeneratedSecrets();

// db/client.ts runs migrations as a side effect of being imported.
await bootstrapAuth();
const { reconciled } = reconcileOrphanedRuns();
if (reconciled.length) {
  console.log(`Reconciled ${reconciled.length} orphaned RUNNING session(s) to ERROR.`);
}

const cfg = await loadConfig();

// After the reconcile above, so a session that is legitimately RUNNING is not swept mid-reconcile.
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

// The sandbox's only route to the network; must listen before a session's first workspace_exec.
startEgressProxy(EGRESS_PROXY_PORT);

// Removes sandbox containers left over from a previous `app` process.
await reconcileSandboxesOnBoot();

// After the sweep above: a sandbox left by the previous process still mounts the whole old workspace.
const workspaceMigration = await migrateWorkspaceLayout();
if (workspaceMigration.movedToShared || workspaceMigration.spillDirsMoved) {
  console.log(
    `Workspace: moved ${workspaceMigration.movedToShared} existing item(s) to shared/ and ${workspaceMigration.spillDirsMoved} session spill folder(s) to their sessions.`
  );
}

// Not awaited: a first-boot image build can take minutes and serving HTTP does not depend on it.
// ensureSandbox() awaits the same memoized promise before spawning a container.
ensureExecImage().catch((err) => console.error("Failed to build the exec sandbox image at boot:", err));

// appendEvent scrubs durable payloads against the vault cache, which reads empty until warmed.
// A missing vault password only disables scrubbing, so boot continues.
try {
  await warmVaultCache();
} catch (err) {
  console.error("Failed to warm vault cache at boot — secret scrubbing will no-op until it succeeds:", err);
}

// Tools are resolved per tick so a newly approved skill or MCP server reaches scheduled runs at once.
if (cfg.schedule?.enabled !== false) {
  const getTools = async () => (await assembleTools()).tools;
  startSchedulerTick({ tools: getTools, checkPermission });
  startHeartbeat({ tools: getTools, checkPermission });
}

// Without clearing the intervals, a plain SIGTERM or Ctrl-C leaves them holding the process open.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stopSchedulerTick();
    stopHeartbeat();
    process.exit(0);
  });
}

// Hono's RPC client infers types only from routes registered in one continuous chained
// expression, so every route file chains its handlers instead of calling `app.get(...)` statements.
//
// Mounted under /api so the reverse proxy routes by prefix: several backend prefixes (/skills,
// /vault) collide with frontend SPA routes. Public routes mount first; the auth middleware then
// guards everything registered after it, so a new route is authenticated unless added to `publicApi`.
const publicApi = new Hono().route("/", publicAuthRoutes);

const authedApi = new Hono()
  .use("/*", requireAuth)
  .route("/", authedAuthRoutes)
  .route("/", sseRoutes)
  .route("/", chatRoutes)
  .route("/", sessionFilesRoutes)
  .route("/", sessionRunRoutes)
  .route("/", settingsRoutes)
  .route("/", skillsRoutes)
  .route("/", schedulerRoutes)
  .route("/", vaultRoutes)
  .route("/", execEnvRoutes)
  .route("/", mcpRoutes)
  .route("/", toolsRoutes)
  .route("/", browserWsRoutes)
  .route("/", terminalWsRoutes);

const api = new Hono().route("/", publicApi).route("/", authedApi);

const app = new Hono()
  .use("/*", cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }))
  .route("/api", api);

export type AppType = typeof app;
export default app;
