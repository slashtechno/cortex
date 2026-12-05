// Admin commands for the CLI, served only on a Unix socket in the data folder: reaching it already means holding the data.
import { Hono } from "hono";
import { resetPassword } from "../auth/index.ts";
import type { Store } from "../store/index.ts";

export function adminRoutes(o: { store: Store; passwordFile: string }) {
  const app = new Hono();
  app.post("/password/reset", async (c) => c.json({ password: await resetPassword(o.store, o.passwordFile) }));
  return app;
}
