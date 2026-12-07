// Home's feed: the task whose log holds the posts, "Needs you" across tasks, and Reply, which opens a task seeded with a post.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { DAY_MS, type NeedsYou, type PendingSummary, type HomeState } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import type { Device } from "../store/index.ts";
import { body } from "./body.ts";

const Reply = z.object({ seq: z.number().int().positive() });
const Seen = z.object({ seq: z.number().int().nonnegative() });
// Failed runs older than three days leave Needs you.
const FAILED_FOR_MS = 3 * DAY_MS;

export function homeRoutes(o: ApiDeps, device: (c: Context) => Device | null) {
  const { store } = o;
  const app = new Hono();

  app.get("/home", (c) => c.json({ taskId: store.homeTask().id, quiet: o.settings.isQuiet(Date.now()) } satisfies HomeState));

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
    return c.json({ actions, failed } satisfies NeedsYou);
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
    const projectId = (e.data.scheduleId && store.schedule(e.data.scheduleId)?.projectId) || "p_home";
    const m = o.modelFor(projectId);
    if (!m.providerId) return c.json({ error: "No model is set up. Add a provider in Settings." }, 409);
    const at = new Intl.DateTimeFormat("en-GB", { timeZone: o.settings.timeZone(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(e.at);
    const task = store.tx(() => {
      const t = store.createTask({ projectId, providerId: m.providerId, model: m.model, title: `Re: ${e.data.title}`.slice(0, 80) });
      o.tasks.notify(
        t.id,
        {
          source: "schedule",
          ref: e.data.scheduleId,
          requestId: `reply:${b.seq}:${t.id}`,
          text: `From Home (${e.data.label} · ${e.data.title} · ${at}):\n\n${[e.data.text, ...(e.data.items ?? []).map((i) => `- ${i}`)].join("\n")}`,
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
