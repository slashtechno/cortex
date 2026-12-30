// Schedules for the Scheduled screen: list, create, edit, pause, delete, run now, and a schedule's next run times.
import { Hono } from "hono";
import { z } from "zod";
import { MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, type TimingPreview } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { body, Ids } from "./body.ts";

const Timing = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cron"), expr: z.string().max(100) }),
  z.object({ kind: z.literal("every"), minutes: z.number().int() }),
  z.object({ kind: z.literal("once"), at: z.number() }),
]);
const Source = z.object({ tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()) });
const Input = z.object({
  title: z.string().max(MAX_TITLE),
  instruction: z.string().max(MAX_INSTRUCTION),
  filter: z.string().max(MAX_FILTER).optional(),
  timing: Timing,
  source: Source.nullable().optional(),
  targetTaskId: z.string().nullable().optional(),
  projectId: z.string().optional(),
  notify: z.boolean().optional(),
  mode: z.enum(["strict", "auto"]).optional(),
  browser: z.string().max(100).nullable().optional(),
});
/** `originTaskId`: the task whose page it was set on. */
const Create = Input.extend({ originTaskId: z.string().optional() });
const Patch = Input.partial().extend({ enabled: z.boolean().optional() });
const Bulk = z.object({ action: z.enum(["pause", "resume", "delete"]), ids: Ids });

export function scheduleRoutes(o: ApiDeps) {
  const { schedules } = o;
  const app = new Hono();
  const missing = (c: { json: (b: object, s: 404) => Response }) => c.json({ error: "No such schedule" }, 404);

  app.get("/schedules", (c) => c.json(schedules.list()));
  app.post("/schedules", async (c) => {
    const b = await body(c, Create);
    if (b instanceof Response) return b;
    const { originTaskId, ...input } = b;
    return c.json(schedules.create(input, { createdBy: "user", ...(originTaskId ? { originTaskId } : {}) }), 201);
  });
  app.patch("/schedules/:id", async (c) => {
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (!schedules.get(id)) return missing(c);
    const { enabled, ...rest } = b;
    if (Object.keys(rest).length) schedules.update(id, rest);
    return c.json(enabled === undefined ? schedules.get(id) : schedules.setEnabled(id, enabled));
  });
  app.post("/schedules/bulk", async (c) => {
    const b = await body(c, Bulk);
    return b instanceof Response ? b : c.json({ count: schedules.bulk(b.action, b.ids) });
  });
  app.delete("/schedules/:id", (c) => (schedules.remove(c.req.param("id")) ? c.body(null, 204) : missing(c)));
  app.post("/schedules/:id/run", async (c) => {
    if (!schedules.get(c.req.param("id"))) return missing(c);
    await schedules.runNow(c.req.param("id"));
    return c.json(schedules.get(c.req.param("id")));
  });
  app.post("/schedules/preview", async (c) => {
    const b = await body(c, z.object({ timing: Timing }));
    if (b instanceof Response) return b;
    try {
      return c.json(schedules.preview(b.timing) satisfies TimingPreview);
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) } satisfies TimingPreview);
    }
  });
  return app;
}
