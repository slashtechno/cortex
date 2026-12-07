// Liveness (the process answers) and readiness (the database and the box answer).
import { Hono } from "hono";
import type { ApiDeps } from "./deps.ts";

export function healthRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/health/live", (c) => c.json({ ok: true }));
  app.get("/health/ready", async (c) => {
    const db = (() => {
      try {
        return !!o.store.db.query("SELECT 1").get();
      } catch {
        return false;
      }
    })();
    // An authenticated call, so a token mismatch shows as not ready.
    const box = await o.box.listeners().then(
      () => true,
      () => false,
    );
    return c.json({ ok: db && box, database: db, box }, db && box ? 200 : 503);
  });
  return app;
}
