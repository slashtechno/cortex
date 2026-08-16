import { Hono } from "hono";
import { listExecEnvVars, setExecEnvVar, deleteExecEnvVar } from "../vault/execEnv.ts";

export const execEnvRoutes = new Hono();

// Names only, never values — same rule as /vault.
execEnvRoutes.get("/exec-env", async (c) => c.json({ keys: await listExecEnvVars() }));

// Names that would clobber something the exec container's own shell relies on
// (PATH resolution, dynamic linker) rather than acting as an app-level credential.
const UNSAFE_ENV_NAMES = new Set(["PATH", "HOME", "LD_PRELOAD", "LD_LIBRARY_PATH"]);
const VALID_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

execEnvRoutes.post("/exec-env", async (c) => {
  const { key, value } = await c.req.json<{ key: string; value: string }>();
  if (!key || !value) return c.json({ error: "key and value required" }, 400);
  if (!VALID_ENV_NAME.test(key) || UNSAFE_ENV_NAMES.has(key)) {
    return c.json({ error: `"${key}" is not a valid exec env var name` }, 400);
  }
  await setExecEnvVar(key, value);
  return c.json({ ok: true });
});

execEnvRoutes.delete("/exec-env/:key", async (c) => {
  const removed = await deleteExecEnvVar(c.req.param("key"));
  if (!removed) return c.notFound();
  return c.json({ ok: true });
});
