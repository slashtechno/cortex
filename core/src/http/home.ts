// Home, derived from tasks: what waits on the user, task by task, and the updates scheduled runs left, newest first.
import { Hono } from "hono";
import { DAY_MS, scheduleState, type NeedsYou, type Update, type Updates } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { isQuietReply, withoutQuietToken } from "../store/index.ts";

// Failed runs older than three days leave Needs you.
const FAILED_FOR_MS = 3 * DAY_MS;
// Updates per page of Home's list.
const PAGE = 20;

export function homeRoutes(o: ApiDeps) {
  const { store, skills, schedules: scheduled } = o;
  const app = new Hono();

  app.get("/needs", async (c) => {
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
    const suggested = { notes: store.suggestedNotes().length, skills: (await skills.suggestions()).length, schedules: scheduled.list().filter((w) => scheduleState(w) === "suggested").length };
    return c.json({ tasks, failed, schedules, suggested } satisfies NeedsYou);
  });

  // A run still going (its text is null) or one that found nothing worth the user's time is not an update.
  app.get("/updates", (c) => {
    // The cursor is "<created_at>:<id>" of the last row read; ids order with time, so a tie at a page's edge is not lost.
    const [at, id] = (c.req.query("before") ?? "").split(":");
    let cursor = at && id ? { at: Number(at), id } : undefined;
    const updates: Update[] = [];
    // Rows that are not updates are skipped by reading on, so a page is never empty while earlier updates exist.
    let more = true;
    while (more && updates.length < PAGE) {
      const rows = store.updates(PAGE, cursor);
      for (const r of rows) if (r.text !== null && !isQuietReply(r.text)) updates.push({ taskId: r.id, title: r.title, scheduleId: r.scheduleId, at: r.at, text: withoutQuietToken(r.text) });
      const last = rows.at(-1);
      more = rows.length === PAGE;
      cursor = last && { at: last.at, id: last.id };
    }
    return c.json({ updates, earlier: more && cursor ? `${cursor.at}:${cursor.id}` : null } satisfies Updates);
  });

  return app;
}
