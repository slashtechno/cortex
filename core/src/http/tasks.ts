// Tasks, messages, approvals, stop, resume, edit-and-retry, compaction, move and export.
import { Hono, type Context } from "hono";
import { attachment } from "./attachment.ts";
import { z } from "zod";
import { Busy } from "../runner/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body, Ids, Move } from "./body.ts";
import { MAX_MESSAGE, MAX_TITLE, emptyView, itemsBefore, replay, type ItemsPage, type TaskSummary } from "@cortex/shared";
import { SNAPSHOT_ITEMS } from "./stream.ts";
import { UNCATEGORIZED } from "../store/index.ts";
import { exportMarkdown } from "../tasks/export.ts";

// An attachment is named within the task's folder, where the web uploaded it.
const FileName = z
  .string()
  .min(1)
  .max(255)
  .refine((n) => !n.includes("/") && n !== "." && n !== "..", "an attachment is a name in the task's folder");
const Send = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(MAX_MESSAGE, `A message is at most ${MAX_MESSAGE.toLocaleString("en-US")} characters; attach long text as a file.`),
  requestId: z.string().min(8).max(100),
  attachments: z.array(FileName).optional(),
});
const Retry = Send.omit({ attachments: true }).extend({ seq: z.number().int().positive() });
const Create = z.object({
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).max(300).optional(),
  projectId: z.string().optional(),
  browser: z.string().max(100).nullable().optional(),
  mode: z.enum(["strict", "auto"]).optional(),
});
const Patch = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE).optional(),
  mode: z.enum(["strict", "auto"]).optional(),
  browser: z.string().max(100).nullable().optional(),
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).max(300).optional(),
});
const Decide = z.object({ decision: z.enum(["approve", "deny"]) });
const DecideAll = z.object({ approve: Ids.optional(), deny: Ids.optional() }).refine((b) => b.approve || b.deny, "Nothing to decide.");
const Export = z.object({ format: z.enum(["md", "json"]), reasoning: z.literal("1").optional(), tools: z.literal("1").optional() });

export function taskRoutes(o: ApiDeps) {
  const { store, tasks, runner } = o;
  const app = new Hono();
  const known = (c: Context) => !!store.task(c.req.param("id")!);
  const missing = (c: Context) => c.json({ error: "No such task" }, 404);

  const listed = (): TaskSummary[] => store.tasks().map((t) => (runner.compacting(t.id) ? { ...t, compacting: true } : t));

  app.get("/tasks", (c) => c.json(listed()));

  app.post("/tasks", async (c) => {
    const b = await body(c, Create);
    if (b instanceof Response) return b;
    if (b.projectId && !store.project(b.projectId)) return c.json({ error: "No such project" }, 404);
    const fallback = o.modelFor(b.projectId ?? UNCATEGORIZED);
    const ref = b.providerId && b.model ? { providerId: b.providerId, model: b.model } : fallback.providerId ? { providerId: fallback.providerId, model: fallback.model } : null;
    if (!ref) return c.json({ error: "No model is set up. Add a provider in Settings." }, 409);
    if (!store.provider(ref.providerId)) return c.json({ error: "No such provider" }, 404);
    if (b.browser && !o.connections.isBrowser(b.browser)) return c.json({ error: "No such browser" }, 404);
    return c.json(
      store.createTask({ ...(b.projectId ? { projectId: b.projectId } : {}), ...(b.mode ? { mode: b.mode } : {}), providerId: ref.providerId, model: ref.model, browser: b.browser ?? null }),
      201,
    );
  });

  // The title, mode and browser may change at any time (they apply to the next call; a browser added is offered from the next run); the model only while nothing runs.
  app.patch("/tasks/:id", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (b.browser && !o.connections.isBrowser(b.browser)) return c.json({ error: "No such browser" }, 404);
    if (b.providerId || b.model) {
      if (!b.providerId || !b.model) return c.json({ error: "Give both the provider and the model." }, 400);
      if (!store.provider(b.providerId)) return c.json({ error: "No such provider" }, 404);
      if (store.liveRun(id)) return c.json({ error: "The task is running. Stop it or wait, then change the model." }, 409);
      store.setTaskModel(id, b.providerId, b.model);
    }
    if (b.mode) store.setTaskMode(id, b.mode);
    if (b.browser !== undefined) store.setTaskBrowser(id, b.browser);
    if (b.title) store.setTitle(id, b.title);
    return c.json(listed().find((t) => t.id === id) ?? null);
  });

  // "Load earlier": items before the first one a windowed snapshot held.
  app.get("/tasks/:id/items", (c) => {
    const task = store.task(c.req.param("id"));
    if (!task) return missing(c);
    // Without before, the latest page.
    const raw = c.req.query("before");
    const before = raw === undefined ? Number.POSITIVE_INFINITY : Number(raw);
    if (raw !== undefined && (!Number.isInteger(before) || before < 1)) return c.json({ error: "before must be an event number" }, 400);
    return c.json(itemsBefore(replay(store.events(task.id), emptyView(task.epoch)), before, SNAPSHOT_ITEMS) satisfies ItemsPage);
  });

  // Markdown to read, with the parts asked for; or JSON with the task and its children, every event as stored.
  app.get("/tasks/:id/export", (c) => {
    const task = store.task(c.req.param("id"));
    if (!task) return missing(c);
    const q = Export.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "format must be md or json" }, 400);
    const { format, reasoning, tools } = q.data;
    const recorded = ({ id, title, kind, parentId, model, mode }: typeof task) => ({
      id,
      title,
      kind,
      parentId,
      model,
      mode,
      events: store.events(id).map((e) => ({ ...e, at: new Date(e.at).toISOString() })),
    });
    const text =
      format === "json"
        ? JSON.stringify([task, ...store.children(task.id).map((t) => store.task(t.id)!)].map(recorded), null, 2)
        : exportMarkdown(task.title, replay(store.events(task.id)).items, { reasoning: !!reasoning, tools: !!tools }, o.settings.timeZone());
    return c.body(text, 200, {
      "content-type": format === "json" ? "application/json" : "text/markdown; charset=utf-8",
      "content-disposition": attachment(`${task.title || "task"}.${format}`),
      "cache-control": "no-store",
    });
  });

  app.post("/tasks/seen", async (c) => {
    const b = await body(c, z.object({ tasks: z.array(z.object({ id: z.string(), seq: z.number().int() })).min(1) }));
    if (b instanceof Response) return b;
    for (const { id, seq } of b.tasks) {
      store.seen(id, seq);
      o.push.seen(id);
    }
    return c.body(null, 204);
  });

  app.post("/tasks/:id/unread", (c) => {
    if (!known(c)) return missing(c);
    return store.unread(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "It has no result yet." }, 409);
  });

  app.post("/tasks/move", async (c) => {
    const b = await body(c, Move);
    return b instanceof Response ? b : c.json(o.projects.moveTasks(b.ids, b.projectId));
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

  app.post("/tasks/:id/resume", (c) => {
    if (!known(c)) return missing(c);
    tasks.resume(c.req.param("id"));
    return c.body(null, 202);
  });

  app.post("/tasks/:id/retry", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Retry);
    if (b instanceof Response) return b;
    await runner.retry(c.req.param("id"), b.seq, b.text, b.requestId);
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

  // Only the ids the user confirmed, so a call that came in meanwhile waits for its own decision.
  app.post("/actions", async (c) => {
    const b = await body(c, DecideAll);
    if (b instanceof Response) return b;
    const r = runner.decideAll(b.approve ?? [], b.deny ?? []);
    r.done.catch((e) => console.error(`core: approving stopped: ${e instanceof Error ? e.message : e}`));
    return c.json({ count: r.count }, 202);
  });

  // A second tap, from this device or another, finds the action already settled.
  app.post("/actions/:id", async (c) => {
    const b = await body(c, Decide);
    if (b instanceof Response) return b;
    const r = runner.decide(c.req.param("id"), b.decision);
    r.done.catch((e) => console.error(`core: approving stopped: ${e instanceof Error ? e.message : e}`));
    if (r.ok) return c.json({ state: r.action.state }, 202);
    if (!r.action) return c.json({ error: "No such action" }, 404);
    return c.json({ error: `Already ${r.action.state}.`, state: r.action.state }, 409);
  });

  return app;
}
