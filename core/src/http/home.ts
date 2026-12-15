// Home, derived from tasks: what waits on the user, task by task, and the updates scheduled runs left, newest first.
import { Hono } from "hono";
import { DAY_MS, type NeedsYou, type Updates } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { isQuietReply, withoutQuietToken } from "../store/index.ts";

// Failed runs older than three days leave Needs you.
const FAILED_FOR_MS = 3 * DAY_MS;
// Updates per page of Home's list.
const PAGE = 20;

export function homeRoutes(o: ApiDeps) {
  const { store } = o;
  const app = new Hono();

  app.get("/needs", (c) => {
    const byTask = Map.groupBy(store.allPending(), (a) => a.taskId);
    const tasks = [...byTask].map(([taskId, list]) => ({ taskId, title: store.task(taskId)?.title ?? "", count: list.length, since: list[0]!.createdAt }));
    const failed = store.failedRuns(Date.now() - FAILED_FOR_MS).map((f) => {
      const end = store.events(f.taskId).findLast((e) => e.type === "run.finished" && e.data.runId === f.runId);
      return { ...f, error: (end?.type === "run.finished" && end.data.error) || "The run failed." };
    });
    // A scheduled run that failed is already listed above.
    const runs = new Set(failed.map((f) => f.taskId));
    const schedules = store
      .schedules()
      .filter((w) => w.enabled && w.lastStatus === "failed" && !(w.lastTaskId && runs.has(w.lastTaskId)))
      .map((w) => ({ id: w.id, title: w.title, error: w.lastResult ?? "The last run failed.", at: w.lastAt ?? w.createdAt }));
    return c.json({ tasks, failed, schedules } satisfies NeedsYou);
  });

  // A run still going (its text is null) or one that found nothing worth the user's time is not an update.
  app.get("/updates", (c) => {
    // The cursor is "<created_at>:<id>" of the last row shown; ids order with time, so a tie at a page's edge is not lost.
    const [at, id] = (c.req.query("before") ?? "").split(":");
    const rows = store.updates(PAGE, at && id ? { at: Number(at), id } : undefined);
    const waiting = Map.groupBy(store.allPending(), (a) => a.taskId);
    const updates = rows.flatMap((r) =>
      r.text === null || isQuietReply(r.text) ? [] : [{ taskId: r.id, title: r.title, at: r.at, text: withoutQuietToken(r.text), waiting: waiting.get(r.id)?.length ?? 0 }],
    );
    const last = rows.at(-1);
    return c.json({ updates, earlier: rows.length === PAGE && last ? `${last.at}:${last.id}` : null } satisfies Updates);
  });

  return app;
}
