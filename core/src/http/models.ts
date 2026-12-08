// Providers, their model lists, the model choices (default, background, reviewer, search), web search's key, and the first-run state.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Kind = z.enum(["ollama", "ollama-cloud", "openai-compatible"]);
const Provider = z.object({
  kind: Kind,
  name: z.string().max(80),
  url: z.string().max(500),
  apiKey: z.string().max(4000).nullable().optional(),
  options: z.object({ numCtx: z.number().int().optional(), keepAlive: z.string().max(20).optional() }).optional(),
});
const Ref = z.object({ providerId: z.string().min(1), model: z.string().min(1).max(300) }).nullable();
const Choices = z.object({ default: Ref.optional(), background: Ref.optional(), reviewer: Ref.optional(), search: Ref.optional() });
const SearchKey = z.object({ key: z.string().max(500).nullable() });

export function modelRoutes(o: ApiDeps) {
  const { models, store } = o;
  const app = new Hono();

  app.get("/setup", async (c) => c.json(await models.setup()));

  app.get("/providers", (c) => c.json(models.providers()));
  app.post("/providers", async (c) => {
    const b = await body(c, Provider);
    if (b instanceof Response) return b;
    try {
      const p = models.add(b);
      return c.json({ provider: p, models: await models.listOne(p.id) }, 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/providers/:id", async (c) => {
    const b = await body(c, Provider);
    if (b instanceof Response) return b;
    try {
      const p = models.update(c.req.param("id"), b);
      return c.json({ provider: p, models: await models.listOne(p.id) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/providers/:id", (c) => (models.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such provider" }, 404)));
  app.get("/providers/:id/models", async (c) => {
    try {
      return c.json(await models.listOne(c.req.param("id")));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/models", async (c) => c.json(await models.lists()));
  app.get("/models/choices", (c) => c.json(models.choices()));
  app.patch("/models/choices", async (c) => {
    const b = await body(c, Choices);
    if (b instanceof Response) return b;
    try {
      for (const k of ["default", "background", "reviewer", "search"] as const) if (b[k] !== undefined) models.setChoice(k, b[k]);
      return c.json(models.choices());
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/settings/search", (c) => c.json({ hasKey: !!store.home().searchKey }));
  app.put("/settings/search", async (c) => {
    const b = await body(c, SearchKey);
    if (b instanceof Response) return b;
    store.setHome({ searchKey: b.key ? o.vault.seal(b.key) : null });
    return c.json({ hasKey: !!b.key });
  });

  return app;
}
