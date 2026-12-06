// Wakes for the Watching panel: list, create, edit, pause, delete, run now, and a schedule's next run times.
import { Hono } from "hono";
import { z } from "zod";
import type { SchedulePreview } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Schedule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cron"), expr: z.string().max(100) }),
  z.object({ kind: z.literal("every"), minutes: z.number().int() }),
  z.object({ kind: z.literal("once"), at: z.number() }),
]);
const Source = z.object({ tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()) });
const Input = z.object({
  title: z.string().max(200),
  instruction: z.string().max(8000),
  filter: z.string().max(2000).optional(),
  schedule: Schedule,
  source: Source.nullable().optional(),
  target: z.enum(["updates", "new_task", "task"]),
  targetTaskId: z.string().nullable().optional(),
  projectId: z.string().optional(),
  notify: z.boolean().optional(),
});
const Patch = Input.partial().extend({ enabled: z.boolean().optional() });

export function wakeRoutes(o: ApiDeps) {
  const { wakes } = o;
  const app = new Hono();
  const missing = (c: { json: (b: object, s: 404) => Response }) => c.json({ error: "No such wake" }, 404);

  app.get("/wakes", (c) => c.json(wakes.list()));
  app.post("/wakes", async (c) => {
    const b = await body(c, Input);
    if (b instanceof Response) return b;
    try {
      return c.json(wakes.create(b, { createdBy: "user" }), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/wakes/:id", async (c) => {
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (!wakes.get(id)) return missing(c);
    try {
      const { enabled, ...rest } = b;
      if (Object.keys(rest).length) wakes.update(id, rest);
      return c.json(enabled === undefined ? wakes.get(id) : wakes.setEnabled(id, enabled));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/wakes/:id", (c) => (wakes.remove(c.req.param("id")) ? c.body(null, 204) : missing(c)));
  app.post("/wakes/:id/run", async (c) => {
    if (!wakes.get(c.req.param("id"))) return missing(c);
    await wakes.runNow(c.req.param("id"));
    return c.json(wakes.get(c.req.param("id")));
  });
  app.post("/wakes/preview", async (c) => {
    const b = await body(c, z.object({ schedule: Schedule }));
    if (b instanceof Response) return b;
    try {
      return c.json(wakes.preview(b.schedule) satisfies SchedulePreview);
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) } satisfies SchedulePreview);
    }
  });
  return app;
}
