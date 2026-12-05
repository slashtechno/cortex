// HTTP API and the live stream. Routes only translate; behavior lives in tasks, runner and store.
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { replay, type Delta, type StreamFrame } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Tasks } from "../tasks/index.ts";
import type { Runner } from "../runner/index.ts";
import type { ModelProvider } from "../ports/model.ts";

const Send = z.object({ text: z.string().trim().min(1).max(100_000), requestId: z.string().min(8).max(100) });
const Create = z.object({ model: z.string().min(1), projectId: z.string().optional() });

export function createApi(o: { hosts: Set<string>; store: Store; tasks: Tasks; runner: Runner; model: ModelProvider; deltas: Map<string, Delta>; onDelta: Set<(taskId: string, d: Delta | null) => void> }) {
  const { store, tasks, runner } = o;
  const app = new Hono().basePath("/api");

  app.onError((err, c) => c.json({ error: err.message }, 500));

  // DNS rebinding sends a foreign hostname to a loopback address, so every request must name a host Cortex serves,
  // and a state-changing one must also come from such an origin.
  const allowed = (host: string | undefined) => !!host && o.hosts.has(new URL(`http://${host}`).hostname.toLowerCase());
  app.use(async (c, next) => {
    if (!allowed(c.req.header("host"))) return c.json({ error: "Unknown host" }, 421);
    const origin = c.req.header("origin");
    if (c.req.method !== "GET" && origin && !(URL.canParse(origin) && allowed(new URL(origin).host))) return c.json({ error: "Cross-origin request refused" }, 403);
    await next();
  });

  app.get("/health", (c) => c.json({ ok: true }));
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
    const body = Create.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, 400);
    return c.json(store.createTask(body.data), 201);
  });

  app.delete("/tasks/:id", async (c) => {
    if (!store.task(c.req.param("id"))) return c.json({ error: "No such task" }, 404);
    runner.remove(c.req.param("id"));
    return c.body(null, 204);
  });

  app.post("/tasks/:id/messages", async (c) => {
    const id = c.req.param("id");
    if (!store.task(id)) return c.json({ error: "No such task" }, 404);
    const body = Send.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, 400);
    tasks.submit(id, body.data);
    return c.body(null, 202);
  });

  app.post("/tasks/:id/stop", (c) => {
    runner.stop(c.req.param("id"));
    return c.body(null, 202);
  });

  // One connection per tab: list invalidations always, plus the open task's snapshot, events and deltas.
  app.get("/stream", (c) => {
    const id = c.req.query("task") || null;
    if (id && !store.task(id)) return c.json({ error: "No such task" }, 404);
    return streamSSE(c, async (sse) => {
      const queue: StreamFrame[] = [];
      let wake = () => {};
      const push = (f: StreamFrame) => (queue.push(f), wake());
      const offEvent = store.onEvent((taskId, event) => {
        push({ type: "changed", resource: "task", id: taskId });
        if (taskId === id) push({ type: "event", event });
      });
      const onDelta = (taskId: string, delta: Delta | null) => taskId === id && push({ type: "delta", delta });
      o.onDelta.add(onDelta);
      sse.onAbort(() => {
        offEvent();
        o.onDelta.delete(onDelta);
        wake();
      });
      if (id) {
        const view = replay(store.events(id));
        await sse.writeSSE({ data: JSON.stringify({ type: "snapshot", view: { ...view, live: o.deltas.get(id) ?? null } } satisfies StreamFrame) });
      }
      while (!sse.aborted) {
        if (!queue.length) await Promise.race([new Promise<void>((r) => (wake = r)), sse.sleep(15_000)]);
        if (!queue.length && !sse.aborted) await sse.writeSSE({ event: "ping", data: "" });
        // Only the newest delta and one notice per changed resource matter within a batch.
        const batch = queue.splice(0);
        const lastDelta = batch.findLastIndex((f) => f.type === "delta");
        const seen = new Set<string>();
        for (const [i, f] of batch.entries()) {
          if (f.type === "delta" && i !== lastDelta) continue;
          if (f.type === "changed") {
            const key = `${f.resource}:${f.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          await sse.writeSSE({ data: JSON.stringify(f) });
        }
      }
    });
  });

  return app;
}
