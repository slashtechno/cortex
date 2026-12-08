// Task search for the palette and the composer's @ picker, and how far the search model has indexed.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { MAX_HITS, MAX_QUERY } from "../search/index.ts";

const Query = z.object({
  q: z.string().trim().min(1).max(MAX_QUERY),
  project: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_HITS).default(MAX_HITS),
});

export function searchRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/search", async (c) => {
    const q = Query.safeParse(c.req.query());
    if (!q.success) return c.json({ error: q.error.issues[0]?.message ?? "Invalid search" }, 400);
    if (q.data.project && !o.store.project(q.data.project)) return c.json({ error: "No such project" }, 404);
    return c.json(await o.search.search(q.data.q, { projectId: q.data.project ?? null }, q.data.limit));
  });
  app.get("/search/index", (c) => c.json(o.search.status()));
  return app;
}
