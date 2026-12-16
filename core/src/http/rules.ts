// Rules for Auto mode: list, add and delete.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { ruleTakesPattern } from "@cortex/shared";

const Create = z
  .object({
    tool: z
      .string()
      .trim()
      .min(1, "Name a tool, or * for every tool.")
      .max(100)
      .regex(/^[A-Za-z0-9_*-]+$/, "Tool names take letters, digits, _, - and *."),
    pattern: z.string().trim().max(500).nullable().optional(),
    verdict: z.enum(["allow", "ask", "deny"]),
  })
  .refine((r) => !r.pattern || ruleTakesPattern(r.tool), { message: "A command pattern applies only to bash.", path: ["pattern"] });

export function ruleRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/rules", (c) => c.json(o.store.rules()));
  app.post("/rules", async (c) => {
    const b = await body(c, Create);
    if (b instanceof Response) return b;
    return c.json(o.store.createRule({ tool: b.tool, pattern: b.pattern || null, verdict: b.verdict }), 201);
  });
  app.delete("/rules/:id", (c) => (o.store.deleteRule(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such rule" }, 404)));
  return app;
}
