// The agent's own surface over scheduled tasks: propose new (capability: null, mirrors
// propose_skill exactly — a proposal can't fire until a human approves it), propose an update to
// an existing one (same review gate, mirrors re-proposing a skill name), and list (also null,
// read-only). Approve/reject/deactivate/reactivate/permanent delete stay human-only, reached
// through routes/scheduler.ts, never agent tools. Shared DB fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { createSession } = await import("../src/db/sessions.ts");
const { builtinTools } = await import("../src/tools/index.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { getJob, deleteJob } = await import("../src/scheduler/jobs.ts");

function tool(name: string) {
  const t = builtinTools().find((t) => t.name === name)!;
  expect(t.capability).toBeNull();
  return t;
}

test("propose_scheduled_task lands 'proposed' at the calling session's mode, list_scheduled_tasks sees it", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });

  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-job", cron: "0 8 * * *", goal: "do the thing" })
  )) as { id: string; status: string; mode: string };
  expect(created.status).toBe("proposed");
  expect(created.mode).toBe("ask");
  expect(getJob(created.id)?.status).toBe("proposed");

  const listed = (await runWithSession(session.id, () => tool("list_scheduled_tasks").execute({}))) as {
    jobs: { id: string }[];
  };
  expect(listed.jobs.some((j) => j.id === created.id)).toBe(true);

  deleteJob(created.id);
});

test("propose_scheduled_task with runOnce:true records it, still requires approval to ever fire", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-one-shot", cron: "0 8 * * *", goal: "goal", runOnce: true })
  )) as { id: string; runOnce: boolean; status: string };
  expect(created.runOnce).toBe(true);
  expect(created.status).toBe("proposed");

  deleteJob(created.id);
});

test("the agent has no tool that approves, rejects, deactivates, reactivates, or deletes a scheduled task", () => {
  const names = builtinTools().map((t) => t.name);
  expect(names).not.toContain("update_scheduled_task");
  expect(names).not.toContain("delete_scheduled_task");
  expect(names).not.toContain("schedule_task"); // renamed to propose_scheduled_task
  expect(names).not.toContain("approve_scheduled_task");
  expect(names).not.toContain("deactivate_scheduled_task");
});

test("propose_job_update flips an approved task back to 'proposed' and only changes given fields", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });
  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-update-target", cron: "0 8 * * *", goal: "original goal" })
  )) as { id: string };

  // approve_scheduled_task isn't an agent tool (see the test above) — approve directly via the
  // module the human-facing route also calls, same as the route would.
  const { approveJob } = await import("../src/scheduler/jobs.ts");
  approveJob(created.id);
  expect(getJob(created.id)?.status).toBe("approved");

  const updated = (await runWithSession(session.id, () =>
    tool("propose_job_update").execute({ id: created.id, goal: "updated goal" })
  )) as { id: string; status: string };
  expect(updated.status).toBe("proposed");

  const job = getJob(created.id)!;
  expect(job.status).toBe("proposed");
  expect(job.goal).toBe("updated goal");
  expect(job.name).toBe("agent-update-target"); // untouched field kept its value
  expect(job.cron).toBe("0 8 * * *");

  deleteJob(created.id);
});

test("propose_job_update refuses to rename a task to one that already exists", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const a = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-dup-a", cron: "0 8 * * *", goal: "a" })
  )) as { id: string };
  const b = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-dup-b", cron: "0 8 * * *", goal: "b" })
  )) as { id: string };

  await expect(
    runWithSession(session.id, () => tool("propose_job_update").execute({ id: b.id, name: "agent-dup-a" }))
  ).rejects.toThrow(/already exists/);

  deleteJob(a.id);
  deleteJob(b.id);
});
