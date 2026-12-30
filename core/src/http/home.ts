// Home, derived from tasks: what waits on the user, task by task, and the results they have yet to read, newest first.
import { Hono } from "hono";
import { scheduleState, type NeedsYou, type Update } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";

export function homeRoutes(o: ApiDeps) {
  const { store } = o;
  const app = new Hono();

  app.get("/needs", async (c) => {
    const byTask = Map.groupBy(store.allPending(), (a) => a.taskId);
    const tasks = [...byTask].map(([taskId, list]) => ({ taskId, title: store.task(taskId)?.title ?? "", count: list.length, since: list[0]!.createdAt }));
    // One being tried again is at work, not failed.
    const failed = store.unseen().flatMap((u) => (u.failedRun && !store.liveRun(u.taskId) ? [{ runId: u.failedRun, taskId: u.taskId, taskTitle: u.title, at: u.at, error: u.text }] : []));
    const schedules = store
      .schedules()
      .filter((w) => w.enabled && w.lastStatus === "failed")
      .map((w) => ({ id: w.id, title: w.title, error: w.lastResult ?? "The last run failed.", at: w.lastAt ?? w.createdAt }));
    const suggested = { memories: store.suggestedMemories().length, skills: store.skillSuggestions().length, schedules: store.schedules().filter((w) => scheduleState(w) === "suggested").length };
    return c.json({ tasks, failed, schedules, suggested } satisfies NeedsYou);
  });

  app.get("/updates", (c) => {
    const updates = store.unseen().filter((u) => !u.failedRun);
    return c.json(updates.map(({ taskId, title, seq, at, text }): Update => ({ taskId, title, seq, at, text })));
  });

  return app;
}
