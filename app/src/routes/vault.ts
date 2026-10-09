import { Hono } from "hono";
import { z } from "zod";
import { deleteVaultSecret, setVaultSecret } from "../vault/vault.ts";
import { assertUserKey, forgetSecretSettings, listVaultInfo, secretUsage, setShellEnabled } from "../secrets/vaultSecrets.ts";
import { jsonBody, badRequest } from "./validate.ts";

const setSecretSchema = z.object({ key: z.string().optional(), value: z.string().optional() });
const shellSchema = z.object({ enabled: z.boolean() });

export const vaultRoutes = new Hono()
  // Names, the shell switch and last use; never values.
  .get("/vault", async (c) => c.json({ keys: await listVaultInfo() }))
  .post("/vault", jsonBody(setSecretSchema), async (c) => {
    const { key, value } = c.req.valid("json");
    if (!key || !value) return c.json({ error: "key and value required" }, 400);
    try {
      assertUserKey(key);
    } catch (err) {
      return badRequest(c, err);
    }
    await setVaultSecret(key, value);
    return c.json({ ok: true });
  })
  // Whether commands may ask for this secret by name. Off until switched on.
  .put("/vault/:key/shell", jsonBody(shellSchema), async (c) => {
    const key = c.req.param("key");
    if (!(await listVaultInfo()).some((k) => k.name === key)) return c.notFound();
    setShellEnabled(key, c.req.valid("json").enabled);
    return c.json((await listVaultInfo()).find((k) => k.name === key));
  })
  .delete("/vault/:key", async (c) => {
    const key = c.req.param("key");
    if (!(await deleteVaultSecret(key))) return c.notFound();
    forgetSecretSettings(key);
    return c.json({ ok: true });
  })
  .get("/vault/:key/usage", (c) => c.json({ usage: secretUsage(c.req.param("key")) }));
