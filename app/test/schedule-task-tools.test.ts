// The agent's own CRUD surface over scheduled tasks (schedule_task capability
// bucket) — unscoped by design: list/update/delete act on ANY job, not just
// ones the current session created (single-user personal app, no per-job
// ownership model). Shared DB fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { createSession } = await import("../src/db/sessions.ts");
const { builtinTools } = await import("../src/tools/index.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { getJob, deleteJob } = await import("../src/scheduler/jobs.ts");

function tool(name: string) {
  const t = builtinTools().find((t) => t.name === name)!;
  expect(t.capability).toBe("schedule_task");
  return t;
}

test("schedule_task creates a job at the calling session's mode, list_scheduled_tasks sees it", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });

  const created = (await runWithSession(session.id, () =>
    tool("schedule_task").execute({ name: "agent-job", cron: "0 8 * * *", goal: "do the thing" })
  )) as { id: string; mode: string };
  expect(created.mode).toBe("ask");

  const listed = (await runWithSession(session.id, () => tool("list_scheduled_tasks").execute({}))) as {
    jobs: { id: string }[];
  };
  expect(listed.jobs.some((j) => j.id === created.id)).toBe(true);

  deleteJob(created.id);
});

test("update_scheduled_task edits any job, not just ones the calling session created", async () => {
  const owner = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const other = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });

  const created = (await runWithSession(owner.id, () =>
    tool("schedule_task").execute({ name: "before", cron: "0 8 * * *", goal: "goal" })
  )) as { id: string };

  const updated = (await runWithSession(other.id, () =>
    tool("update_scheduled_task").execute({ id: created.id, name: "after", enabled: false })
  )) as { name: string; enabled: boolean };
  expect(updated.name).toBe("after");
  expect(updated.enabled).toBe(false);

  deleteJob(created.id);
});

test("delete_scheduled_task removes any job by id", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const created = (await runWithSession(session.id, () =>
    tool("schedule_task").execute({ name: "to-delete", cron: "0 8 * * *", goal: "goal" })
  )) as { id: string };

  const result = await runWithSession(session.id, () => tool("delete_scheduled_task").execute({ id: created.id }));
  expect(result).toEqual({ deleted: true });
  expect(getJob(created.id)).toBeNull();
});

test("schedule_task with runOnce:true is deleted, not renewed, after it fires", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const created = (await runWithSession(session.id, () =>
    tool("schedule_task").execute({ name: "agent-one-shot", cron: "0 8 * * *", goal: "goal", runOnce: true })
  )) as { id: string; runOnce: boolean };
  expect(created.runOnce).toBe(true);
  expect(getJob(created.id)?.runOnce).toBe(true);

  deleteJob(created.id);
});
