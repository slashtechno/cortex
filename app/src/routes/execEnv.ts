import { Hono } from "hono";
import { z } from "zod";
import { listExecEnvVars, setExecEnvVar, deleteExecEnvVar } from "../vault/execEnv.ts";
import { jsonBody } from "./validate.ts";

// Names that would clobber something the exec container's own shell relies on
// (PATH resolution, dynamic linker) rather than acting as an app-level credential.
const UNSAFE_ENV_NAMES = new Set(["PATH", "HOME", "LD_PRELOAD", "LD_LIBRARY_PATH"]);
const VALID_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const setExecEnvSchema = z.object({ key: z.string().optional(), value: z.string().optional() });

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const execEnvRoutes = new Hono()
  // Names only, never values — same rule as /vault.
  .get("/exec-env", async (c) => c.json({ keys: await listExecEnvVars() }))
  .post("/exec-env", jsonBody(setExecEnvSchema), async (c) => {
    const { key, value } = c.req.valid("json");
    if (!key || !value) return c.json({ error: "key and value required" }, 400);
    if (!VALID_ENV_NAME.test(key) || UNSAFE_ENV_NAMES.has(key)) {
      return c.json({ error: `"${key}" is not a valid exec env var name` }, 400);
    }
    await setExecEnvVar(key, value);
    return c.json({ ok: true });
  })
  .delete("/exec-env/:key", async (c) => {
    const removed = await deleteExecEnvVar(c.req.param("key"));
    if (!removed) return c.notFound();
    return c.json({ ok: true });
  });
