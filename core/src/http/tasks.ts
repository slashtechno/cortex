// Tasks, messages, approvals, stop, edit-and-retry, compaction, move and delete.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { Busy, NotFound } from "../runner/index.ts";
import { NotAllowed } from "../lifecycle/index.ts";
import { Invalid } from "../projects/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body, Ids } from "./body.ts";
import { MAX_ATTACHMENTS, MAX_MESSAGE, MAX_TITLE, emptyView, itemsBefore, replay, type ItemsPage } from "@cortex/shared";
import { SNAPSHOT_ITEMS } from "./stream.ts";
import { HOME_PROJECT } from "../store/index.ts";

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
  attachments: z.array(FileName).max(MAX_ATTACHMENTS).optional(),
});
const Retry = Send.omit({ attachments: true }).extend({ seq: z.number().int().positive() });
const Create = z.object({
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).max(300).optional(),
  projectId: z.string().optional(),
  browser: z.string().max(100).nullable().optional(),
});
const Patch = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE).optional(),
  mode: z.enum(["strict", "auto"]).optional(),
  browser: z.string().max(100).nullable().optional(),
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).max(300).optional(),
});
const Decide = z.object({ decision: z.enum(["approve", "deny"]), length: z.enum(["task", "always"]).optional() });
const DecideAll = z.object({ approve: Ids.optional(), deny: Ids.optional() }).refine((b) => b.approve || b.deny, "Nothing to decide.");
const Move = z.object({ projectId: z.string().min(1) });

export function taskRoutes(o: ApiDeps) {
  const { store, tasks, runner } = o;
  const app = new Hono();
  const known = (c: Context) => !!store.task(c.req.param("id")!);
  const missing = (c: Context) => c.json({ error: "No such task" }, 404);

  app.get("/tasks", (c) => c.json(store.tasks()));

  app.post("/tasks", async (c) => {
    const b = await body(c, Create);
    if (b instanceof Response) return b;
    if (b.projectId && !store.project(b.projectId)) return c.json({ error: "No such project" }, 404);
    const fallback = o.modelFor(b.projectId ?? HOME_PROJECT);
    const ref = b.providerId && b.model ? { providerId: b.providerId, model: b.model } : fallback.providerId ? { providerId: fallback.providerId, model: fallback.model } : null;
    if (!ref) return c.json({ error: "No model is set up. Add a provider in Settings." }, 409);
    if (!store.provider(ref.providerId)) return c.json({ error: "No such provider" }, 404);
    if (b.browser && !o.connections.browserKey(b.browser)) return c.json({ error: "No such browser" }, 404);
    return c.json(store.createTask({ ...(b.projectId ? { projectId: b.projectId } : {}), providerId: ref.providerId, model: ref.model, browser: b.browser ?? null }), 201);
  });

  // The title, mode and browser may change at any time (they apply to the next call; a browser added is offered from the next run); the model only while nothing runs.
  app.patch("/tasks/:id", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (b.providerId || b.model) {
      if (!b.providerId || !b.model) return c.json({ error: "Give both the provider and the model." }, 400);
      if (!store.provider(b.providerId)) return c.json({ error: "No such provider" }, 404);
      if (store.liveRun(id)) return c.json({ error: "The task is running. Stop it or wait, then change the model." }, 409);
      store.setTaskModel(id, b.providerId, b.model);
    }
    if (b.mode) store.setTaskMode(id, b.mode);
    if (b.browser && !o.connections.browserKey(b.browser)) return c.json({ error: "No such browser" }, 404);
    if (b.browser !== undefined) store.setTaskBrowser(id, b.browser);
    if (b.title) store.setTitle(id, b.title);
    return c.json(store.tasks().find((t) => t.id === id) ?? null);
  });

  app.delete("/tasks/:id", async (c) => {
    if (!known(c)) return missing(c);
    await o.lifecycle.deleteTask(c.req.param("id"), { deleteNotes: c.req.query("deleteNotes") === "1" });
    return c.body(null, 204);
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

  app.get("/tasks/:id/impact", async (c) => (known(c) ? c.json(await o.lifecycle.taskImpact(c.req.param("id"))) : missing(c)));

  app.post("/tasks/:id/move", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Move);
    if (b instanceof Response) return b;
    try {
      await o.projects.moveTask(c.req.param("id"), b.projectId);
    } catch (e) {
      if (e instanceof NotAllowed) return c.json({ error: e.message }, 409);
      if (e instanceof Invalid) return c.json({ error: e.message }, 404);
      throw e;
    }
    return c.body(null, 204);
  });

  app.post("/tasks/:id/messages", async (c) => {
    if (!known(c)) return missing(c);
    const b = await body(c, Send);
    if (b instanceof Response) return b;
    const most = o.settings.get().attachments;
    if ((b.attachments?.length ?? 0) > most) return c.json({ error: `A message carries at most ${most} files (Settings, Limits).` }, 400);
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
    const r = runner.decide(c.req.param("id"), b.decision, b.length);
    r.done.catch((e) => console.error(`core: approving stopped: ${e instanceof Error ? e.message : e}`));
    if (r.ok) return c.json({ state: r.action.state }, 202);
    if (!r.action) return c.json({ error: "No such action" }, 404);
    return c.json({ error: `Already ${r.action.state}.`, state: r.action.state }, 409);
  });

  return app;
}
