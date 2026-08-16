import { Hono } from "hono";
import { listVaultKeys, setVaultSecret, deleteVaultSecret } from "../vault/vault.ts";
import { assertNotReservedSecretKey } from "../skills/getSecret.ts";

export const vaultRoutes = new Hono();

// Names only, never values — this endpoint must never leak a secret over
// the wire, even to the UI that's supposed to manage them. Excludes reserved
// prefixes (exec_env:, mcp_oauth_state:) — those are managed by their own
// routes/UI sections, not this general list.
vaultRoutes.get("/vault", async (c) => {
  const keys = (await listVaultKeys()).filter((k) => !k.startsWith("exec_env:") && !k.startsWith("mcp_oauth_state:"));
  return c.json({ keys });
});

vaultRoutes.post("/vault", async (c) => {
  const { key, value } = await c.req.json<{ key: string; value: string }>();
  if (!key || !value) return c.json({ error: "key and value required" }, 400);
  try {
    assertNotReservedSecretKey(key);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
  await setVaultSecret(key, value);
  return c.json({ ok: true });
});

vaultRoutes.delete("/vault/:key", async (c) => {
  const removed = await deleteVaultSecret(c.req.param("key"));
  if (!removed) return c.notFound();
  return c.json({ ok: true });
});
