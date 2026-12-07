// Settings, Storage: sizes, the volume warning, and backups (Back up now, Download, Delete).
import { create as contentDisposition } from "content-disposition";
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const Warn = z.object({ volumeWarnPct: z.number().int().min(1).max(100) });

export function storageRoutes(o: ApiDeps) {
  const app = new Hono();

  app.get("/storage", async (c) => c.json(await o.storage()));

  app.patch("/storage", async (c) => {
    const b = await body(c, Warn);
    if (b instanceof Response) return b;
    o.store.setHome({ volumeWarnPct: b.volumeWarnPct });
    return c.json(await o.storage());
  });

  app.post("/backups", async (c) => {
    try {
      return c.json(await o.backups.create("manual"));
    } catch (e) {
      return c.json({ error: `The backup failed: ${e instanceof Error ? e.message : e}` }, 500);
    }
  });

  app.get("/backups/:name", (c) => {
    const path = o.backups.path(c.req.param("name"));
    if (!path) return c.json({ error: "No such backup" }, 404);
    const f = Bun.file(path);
    return new Response(f, {
      headers: { "content-type": "application/x-tar", "content-length": String(f.size), "content-disposition": contentDisposition(c.req.param("name")), "cache-control": "no-store" },
    });
  });

  app.delete("/backups/:name", async (c) => ((await o.backups.remove(c.req.param("name"))) ? c.body(null, 204) : c.json({ error: "No such backup" }, 404)));

  return app;
}
