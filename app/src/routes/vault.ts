import { Hono } from "hono";
import { listVaultKeys, setVaultSecret, deleteVaultSecret } from "../vault/vault.ts";

export const vaultRoutes = new Hono();

// Names only, never values — this endpoint must never leak a secret over
// the wire, even to the UI that's supposed to manage them.
vaultRoutes.get("/vault", async (c) => c.json({ keys: await listVaultKeys() }));

vaultRoutes.post("/vault", async (c) => {
  const { key, value } = await c.req.json<{ key: string; value: string }>();
  if (!key || !value) return c.json({ error: "key and value required" }, 400);
  await setVaultSecret(key, value);
  return c.json({ ok: true });
});

vaultRoutes.delete("/vault/:key", async (c) => {
  const removed = await deleteVaultSecret(c.req.param("key"));
  if (!removed) return c.notFound();
  return c.json({ ok: true });
});
