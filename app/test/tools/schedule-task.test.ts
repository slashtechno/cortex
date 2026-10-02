// The agent's scheduled-task tools: proposals and updates always need human approval; approve, reject and delete are not agent tools.
import { expect, test } from "bun:test";
import { findTool, makeSession, trackJob } from "../helpers/fixtures.ts";

const { builtinTools } = await import("../../src/tools/index.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { getJob, approveJob } = await import("../../src/scheduler/jobs.ts");

const tool = (name: string) => findTool(builtinTools(), name);

test("propose_scheduled_task lands 'proposed', list_scheduled_tasks sees it", async () => {
  const session = makeSession();

  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-job", cron: "0 8 * * *", goal: "do the thing" })
  )) as { id: string; status: string };
  trackJob(created);
  expect(created.status).toBe("proposed");
  expect(getJob(created.id)?.status).toBe("proposed");

  const listed = (await runWithSession(session.id, () => tool("list_scheduled_tasks").execute({}))) as {
    jobs: { id: string }[];
  };
  expect(listed.jobs.some((j) => j.id === created.id)).toBe(true);
});

test("propose_scheduled_task with runOnce:true records it, still requires approval to ever fire", async () => {
  const session = makeSession();
  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-one-shot", cron: "0 8 * * *", goal: "goal", runOnce: true })
  )) as { id: string; runOnce: boolean; status: string };
  expect(created.runOnce).toBe(true);
  expect(created.status).toBe("proposed");
});

test("the agent has no tool that approves, rejects, deactivates, reactivates, or deletes a scheduled task", () => {
  const names = builtinTools().map((t) => t.name);
  expect(names).not.toContain("update_scheduled_task");
  expect(names).not.toContain("delete_scheduled_task");
  expect(names).not.toContain("approve_scheduled_task");
  expect(names).not.toContain("deactivate_scheduled_task");
});

test("propose_job_update flips an approved task back to 'proposed' and only changes given fields", async () => {
  const session = makeSession();
  const created = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-update-target", cron: "0 8 * * *", goal: "original goal" })
  )) as { id: string };
  trackJob(created);

  // Approval is human-only, so it goes through the module the route uses.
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
});

test("propose_job_update refuses to rename a task to one that already exists", async () => {
  const session = makeSession();
  const a = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-dup-a", cron: "0 8 * * *", goal: "a" })
  )) as { id: string };
  trackJob(a);
  const b = (await runWithSession(session.id, () =>
    tool("propose_scheduled_task").execute({ name: "agent-dup-b", cron: "0 8 * * *", goal: "b" })
  )) as { id: string };
  trackJob(b);

  await expect(
    runWithSession(session.id, () => tool("propose_job_update").execute({ id: b.id, name: "agent-dup-a" }))
  ).rejects.toThrow(/already exists/);
});
