// Home's feed: the task whose log holds the posts, "Needs you" across tasks, and Reply, which opens a task seeded with a post.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { DAY_MS, MAX_TITLE, type NeedsYou, type PendingSummary, type HomeState } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { HOME_PROJECT, scheduleKind, type Device } from "../store/index.ts";
import { body } from "./body.ts";

const Reply = z.object({ seq: z.number().int().positive() });
const Seen = z.object({ seq: z.number().int().nonnegative() });
// Failed runs older than three days leave Needs you.
const FAILED_FOR_MS = 3 * DAY_MS;

export function homeRoutes(o: ApiDeps, device: (c: Context) => Device | null) {
  const { store } = o;
  const app = new Hono();

  app.get("/home", (c) => c.json({ taskId: store.homeTask().id } satisfies HomeState));

  app.get("/needs", (c) => {
    const titles = new Map<string, { title: string; kind: PendingSummary["taskKind"] }>();
    const taskOf = (id: string) => {
      if (!titles.has(id)) {
        const t = store.task(id);
        titles.set(id, { title: t?.title ?? "", kind: t?.kind ?? "chat" });
      }
      return titles.get(id)!;
    };
    const actions = store.allPending().map(
      (a): PendingSummary => ({
        actionId: a.id,
        taskId: a.taskId,
        taskTitle: taskOf(a.taskId).title,
        taskKind: taskOf(a.taskId).kind,
        tool: a.tool,
        args: a.args,
        reason: a.reason,
        waits: a.waits,
        createdAt: a.createdAt,
        expiresAt: a.expiresAt,
      }),
    );
    const failed = store.failedRuns(Date.now() - FAILED_FOR_MS).map((f) => {
      const end = store.events(f.taskId).findLast((e) => e.type === "run.finished" && e.data.runId === f.runId);
      return { ...f, error: (end?.type === "run.finished" && end.data.error) || "The run failed." };
    });
    // A routine's failed run is already listed above.
    const runs = new Set(failed.map((f) => f.taskId));
    const schedules = store
      .schedules()
      .filter((w) => w.enabled && w.lastStatus === "failed" && !(w.lastTaskId && runs.has(w.lastTaskId)))
      .map((w) => ({ id: w.id, title: w.title, kind: scheduleKind(w), error: w.lastResult ?? "The last run failed.", at: w.lastAt ?? w.createdAt }));
    return c.json({ actions, failed, schedules } satisfies NeedsYou);
  });

  // Posts up to `seq` are on this device's screen; their notifications close on the other devices.
  app.post("/home/seen", async (c) => {
    const b = await body(c, Seen);
    if (b instanceof Response) return b;
    await o.push.seen(device(c)!.id, b.seq);
    return c.body(null, 204);
  });

  // The new task starts with the post as a notice and waits for the user's first message.
  app.post("/home/reply", async (c) => {
    const b = await body(c, Reply);
    if (b instanceof Response) return b;
    const u = store.homeTask();
    const e = store.events(u.id, b.seq - 1)[0];
    if (e?.seq !== b.seq || e.type !== "post") return c.json({ error: "That post is no longer on Home." }, 404);
    const projectId = (e.data.scheduleId && store.schedule(e.data.scheduleId)?.projectId) || HOME_PROJECT;
    // A routine's post is cut to fit Home; its task holds the whole reply.
    const source = e.data.taskId && store.task(e.data.taskId) ? e.data.taskId : null;
    const m = o.modelFor(projectId);
    if (!m.providerId) return c.json({ error: "No model is set up. Add a provider in Settings." }, 409);
    const task = store.tx(() => {
      const t = store.createTask({ projectId, providerId: m.providerId, model: m.model, title: `Re: ${e.data.title}`.slice(0, MAX_TITLE) });
      o.tasks.notify(
        t.id,
        {
          source: "schedule",
          ref: e.data.scheduleId,
          requestId: `reply:${b.seq}:${t.id}`,
          text: `From Home (${e.data.label} · ${e.data.title}):\n\n${[e.data.text, ...(e.data.items ?? []).map((i) => `- ${i}`)].join("\n")}${source ? `\n\nThe run it reports, in full: read_task /t/${source}` : ""}`,
        },
        "schedule",
        false,
      );
      return t;
    });
    return c.json({ taskId: task.id }, 201);
  });

  return app;
}
