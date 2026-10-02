import { Hono } from "hono";
import { z } from "zod";
import { listVaultKeys, setVaultSecret, deleteVaultSecret } from "../vault/vault.ts";
import { assertNotReservedSecretKey } from "../skills/getSecret.ts";
import { getSecretUsageEvents } from "../db/events.ts";
import { jsonBody, badRequest } from "./validate.ts";

const setSecretSchema = z.object({ key: z.string().optional(), value: z.string().optional() });

export const vaultRoutes = new Hono()
  // Names only, never values. Reserved prefixes (exec_env:, mcp_oauth_state:) belong to their own routes.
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
        return badRequest(c, err);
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
  // Names, skills and timestamps from secret.used audit events; never a value.
  .get("/vault/:key/usage", async (c) => {
    return c.json({ usage: getSecretUsageEvents(c.req.param("key")) });
  });
