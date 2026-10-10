import { Hono } from "hono";
import { cors } from "hono/cors";
import { loadConfig } from "./config/load.ts";
import { publicAuthRoutes, authedAuthRoutes, bootstrapAuth } from "./routes/auth.ts";
import { requireAuth } from "./auth/middleware.ts";
import { viewRoutes } from "./routes/view.ts";
import { chatRoutes } from "./routes/chat.ts";
import { filesRoutes } from "./routes/files.ts";
import { projectRoutes } from "./routes/projects.ts";
import { sessionRunRoutes } from "./routes/sessionRuns.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { skillsRoutes } from "./routes/skills.ts";
import { schedulerRoutes } from "./routes/scheduler.ts";
import { vaultRoutes } from "./routes/vault.ts";
import { appsRoutes } from "./routes/apps.ts";
import { pushRoutes } from "./routes/push.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { csrfGuard } from "./routes/originGuard.ts";
import { browserWsRoutes } from "./routes/browserWs.ts";
import { terminalWsRoutes } from "./routes/terminalWs.ts";
import { startSchedulerTick, stopSchedulerTick } from "./scheduler/tick.ts";
import { startAppsTick, stopAppsTick } from "./apps/supervisor.ts";
import { getBox, startRuntime } from "./runtime/index.ts";
import { runLegacyMigration } from "./migrate/legacy.ts";
import { seedWorkspace, waitForBox } from "./workspace/seed.ts";
import { warmVaultCache } from "./vault/vault.ts";
import { ensureGeneratedSecrets } from "./config/secrets.ts";

// Generates and persists any secret missing from the environment, so `.env` is optional. Must run
// before anything reads CORTEX_VAULT_PASSWORD or EXEC_TOKEN.
await ensureGeneratedSecrets();

// db/client.ts runs migrations as a side effect of being imported.
await bootstrapAuth();
const cfg = await loadConfig();
await warmVaultCache().catch((err) => console.error("Failed to read the vault at boot:", err));

// The run store opens first: it resumes any run an earlier process left unfinished.
await startRuntime();

// The box starts beside the app and may need a moment. Its workspace is prepared, and the old design's
// data moved over once, in the background; serving HTTP does not wait for either.
if (process.env.CORTEX_SKIP_BOX_SETUP !== "1")
  void (async () => {
    if (!(await waitForBox(getBox()))) return console.error("The box did not answer; workspace setup and migration will run on the next start.");
    try {
      await seedWorkspace(getBox());
      const moved = await runLegacyMigration(getBox());
      if (moved !== "skipped") console.log(`Migrated the previous design: ${moved.exported} chat(s) exported to archive/chats.`);
    } catch (err) {
      console.error("Workspace setup or migration failed:", err);
    }
  })();

if (cfg.schedule?.enabled !== false) startSchedulerTick();
if (process.env.CORTEX_SKIP_BOX_SETUP !== "1") startAppsTick();

// Without clearing the intervals, a plain SIGTERM or Ctrl-C leaves them holding the process open.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    stopSchedulerTick();
    stopAppsTick();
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
  .route("/", chatRoutes)
  .route("/", viewRoutes)
  .route("/", filesRoutes)
  .route("/", projectRoutes)
  .route("/", sessionRunRoutes)
  .route("/", settingsRoutes)
  .route("/", skillsRoutes)
  .route("/", schedulerRoutes)
  .route("/", vaultRoutes)
  .route("/", mcpRoutes)
  .route("/", appsRoutes)
  .route("/", pushRoutes)
  .route("/", browserWsRoutes)
  .route("/", terminalWsRoutes);

const api = new Hono().route("/", publicApi).route("/", authedApi);

const app = new Hono()
  .use("/*", cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }))
  .use("/api/*", csrfGuard)
  .route("/api", api);

type AppType = typeof app;
export default app;
