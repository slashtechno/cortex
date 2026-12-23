// Providers, their model lists, the model choices (default, background, reviewer, search), web search, and the first-run state.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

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
const WebSearch = z.object({ use: z.string().max(100).optional(), key: z.string().max(500).nullable().optional() });

export function modelRoutes(o: ApiDeps) {
  const { models, webSearch } = o;
  const app = new Hono();

  app.get("/setup", async (c) => c.json(await models.setup()));

  app.get("/providers", (c) => c.json(models.providers()));
  app.post("/providers", async (c) => {
    const b = await body(c, Provider);
    if (b instanceof Response) return b;
    const p = models.add(b);
    return c.json({ provider: p, models: await models.listOne(p.id) }, 201);
  });
  app.patch("/providers/:id", async (c) => {
    const b = await body(c, Provider);
    if (b instanceof Response) return b;
    const p = models.update(c.req.param("id"), b);
    return c.json({ provider: p, models: await models.listOne(p.id) });
  });
  app.delete("/providers/:id", (c) => (models.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such provider" }, 404)));
  app.get("/providers/:id/models", async (c) => {
    return c.json(await models.listOne(c.req.param("id")));
  });

  app.get("/models/choices", (c) => c.json(models.choices()));
  app.patch("/models/choices", async (c) => {
    const b = await body(c, Choices);
    if (b instanceof Response) return b;
    for (const k of ["default", "background", "reviewer", "search"] as const) if (b[k] !== undefined) models.setChoice(k, b[k]);
    return c.json(models.choices());
  });

  app.get("/settings/search", (c) => c.json(webSearch.settings()));
  app.patch("/settings/search", async (c) => {
    const b = await body(c, WebSearch);
    if (b instanceof Response) return b;
    webSearch.set(b);
    return c.json(webSearch.settings());
  });

  return app;
}
