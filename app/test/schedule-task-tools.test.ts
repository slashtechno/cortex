// The agent's own surface over scheduled tasks: propose (capability: null, mirrors propose_skill
// exactly — a proposal can't fire until a human approves it) and list (also null, read-only).
// Everything that mutates an already-live task — approve/reject/deactivate/reactivate/permanent
// delete — is human-only, reached through routes/scheduler.ts, never an agent tool. Shared DB
// fixture (see app/test/setup.ts).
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

test("the agent has no tool that mutates an already-live scheduled task", () => {
  const names = builtinTools().map((t) => t.name);
  expect(names).not.toContain("update_scheduled_task");
  expect(names).not.toContain("delete_scheduled_task");
  expect(names).not.toContain("schedule_task"); // renamed to propose_scheduled_task
});
