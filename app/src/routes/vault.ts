import { Hono } from "hono";
import { z } from "zod";
import { listVaultKeys, setVaultSecret, deleteVaultSecret } from "../vault/vault.ts";
import { assertNotReservedSecretKey } from "../skills/getSecret.ts";
import { getSecretUsageEvents } from "../db/events.ts";
import { jsonBody } from "./validate.ts";

const setSecretSchema = z.object({ key: z.string().optional(), value: z.string().optional() });

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const vaultRoutes = new Hono()
  // Names only, never values — this endpoint must never leak a secret over
  // the wire, even to the UI that's supposed to manage them. Excludes reserved
  // prefixes (exec_env:, mcp_oauth_state:) — those are managed by their own
  // routes/UI sections, not this general list.
  .get("/vault", async (c) => {
    const keys = (await listVaultKeys()).filter((k) => !k.startsWith("exec_env:") && !k.startsWith("mcp_oauth_state:"));
    return c.json({ keys });
  })
  .post(
    "/vault",
    jsonBody(setSecretSchema),
    async (c) => {
      const { key, value } = c.req.valid("json");
      if (!key || !value) return c.json({ error: "key and value required" }, 400);
      try {
        assertNotReservedSecretKey(key);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
      await setVaultSecret(key, value);
      return c.json({ ok: true });
    }
  )
  .delete("/vault/:key", async (c) => {
    const removed = await deleteVaultSecret(c.req.param("key"));
    if (!removed) return c.notFound();
    return c.json({ ok: true });
  })
  // Names/skills/timestamps only, from secret.used audit events (getSecret.ts) — never a value.
  .get("/vault/:key/usage", async (c) => {
    return c.json({ usage: getSecretUsageEvents(c.req.param("key")) });
  });
