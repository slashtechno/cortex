// Tasks, messages, approvals, stop, edit-and-retry and compaction.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { Busy, NotFound } from "../runner/index.ts";
import type { ApiDeps } from "./deps.ts";

const Send = z.object({ text: z.string().trim().min(1).max(100_000), requestId: z.string().min(8).max(100) });
const Retry = Send.extend({ seq: z.number().int().positive() });
const Create = z.object({ model: z.string().min(1), projectId: z.string().optional() });
const Decide = z.object({ decision: z.enum(["approve", "deny"]) });

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> {
  const r = schema.safeParse(await c.req.json().catch(() => null));
  return r.success ? r.data : c.json({ error: r.error.issues[0]?.message ?? "Invalid request" }, 400);
}

export function taskRoutes(o: ApiDeps) {
  const { store, tasks, runner } = o;
  const app = new Hono();
  const known = (c: Context) => !!store.task(c.req.param("id")!);
  const missing = (c: Context) => c.json({ error: "No such task" }, 404);

  app.get("/models", async (c) => {
    try {
      return c.json(await o.model.list());
    } catch (e) {
      return c.json({ error: `Model server unreachable: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });
  app.get("/projects", (c) => c.json(store.projects()));
  app.get("/tasks", (c) => c.json(store.tasks()));

  app.post("/tasks", async (c) => {
    const b = await body(c, Create);
    if (b instanceof Response) return b;
    return c.json(store.createTask(b), 201);
  });

  app.delete("/tasks/:id", async (c) => {
    if (!known(c)) return missing(c);
    await runner.remove(c.req.param("id"));
    return c.body(null, 204);
  });

  app.post("/tasks/:id/messages", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Send);
    if (b instanceof Response) return b;
    tasks.submit(c.req.param("id"), b);
    return c.body(null, 202);
  });

  app.post("/tasks/:id/stop", (c) => {
    if (!known(c)) return missing(c);
    runner.stop(c.req.param("id"));
    return c.body(null, 202);
  });

  app.post("/tasks/:id/retry", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Retry);
    if (b instanceof Response) return b;
    try {
      await runner.retry(c.req.param("id"), b.seq, b.text, b.requestId);
    } catch (e) {
      if (e instanceof NotFound) return c.json({ error: e.message }, 409);
      throw e;
    }
    return c.body(null, 202);
  });

  app.post("/tasks/:id/compact", async (c) => {
    if (!known(c)) return missing(c);
    try {
      return c.json(await runner.compact(c.req.param("id")));
    } catch (e) {
      if (e instanceof Busy) return c.json({ error: e.message }, 409);
      return c.json({ error: `Compaction failed: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });

  // A second tap, from this device or another, finds the action already settled.
  app.post("/actions/:id", async (c) => {
    const b = await body(c, Decide);
    if (b instanceof Response) return b;
    const r = runner.decide(c.req.param("id"), b.decision);
    if (r.ok) return c.json({ state: r.action.state }, 202);
    if (!r.action) return c.json({ error: "No such action" }, 404);
    return c.json({ error: `Already ${r.action.state}.`, state: r.action.state }, 409);
  });

  return app;
}
