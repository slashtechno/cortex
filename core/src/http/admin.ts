// Admin commands for the CLI, served only on a Unix socket in the data folder: reaching it already means holding the data.
import { Hono } from "hono";
import { resetPassword, setPassword, twoFactorOff } from "../auth/index.ts";
import type { Store } from "../store/index.ts";

/** `applyTailscale` rewrites the sidecar's serve config from the stored mode. */
export function adminRoutes(o: { store: Store; passwordFile: string; applyTailscale?: () => Promise<void> }) {
  const app = new Hono();
  // The container's health check: core answers, so its listeners are up.
  app.get("/health", (c) => c.json({ ok: true }));
  app.post("/password/reset", async (c) => c.json({ password: await resetPassword(o.store, o.passwordFile) }));
  app.post("/password/set", async (c) => {
    const b = (await c.req.json().catch(() => null)) as { password?: unknown } | null;
    if (typeof b?.password !== "string" || !b.password) return c.json({ error: "The password cannot be empty." }, 400);
    await setPassword(o.store, b.password, { file: o.passwordFile });
    return c.body(null, 204);
  });
  app.post("/two-factor/off", async (c) => {
    const funnel = twoFactorOff(o.store);
    if (funnel) await o.applyTailscale?.();
    return c.json({ funnel });
  });
  app.post("/passkeys/clear", (c) => c.json({ removed: o.store.deletePasskeys() }));
  // A consistent copy for a host backup: the lock keeps any other process from reading the file.
  app.post("/db/copy", async (c) => {
    const b = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
    if (typeof b?.path !== "string" || !b.path.startsWith("/")) return c.json({ error: "Give the copy an absolute path." }, 400);
    try {
      o.store.snapshotTo(b.path);
    } catch (e) {
      return c.json({ error: `The copy failed: ${e instanceof Error ? e.message : e}` }, 500);
    }
    return c.body(null, 204);
  });
  return app;
}
