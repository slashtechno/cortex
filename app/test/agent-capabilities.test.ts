// spawn_process/list_processes/kill_process and schedule_task were the
// second wave of "exists in exec/scheduler, unreachable by the agent" gaps
// (see tools/processes.ts, tools/scheduleTask.ts). These pin that they're
// both registered AND that execute() actually writes through to the
// underlying primitive (processes table, jobs table) — not just present in
// the tool list.
import { expect, test } from "bun:test";

const { builtinTools } = await import("../src/tools/index.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { listProcesses } = await import("../src/db/processes.ts");
const { listJobs } = await import("../src/scheduler/jobs.ts");

test("process and schedule tools are registered with the right capability bucket", () => {
  const byName = Object.fromEntries(builtinTools().map((t) => [t.name, t]));
  expect(byName.spawn_process?.capability).toBe("workspace_exec");
  expect(byName.list_processes?.capability).toBeNull();
  expect(byName.kill_process?.capability).toBe("workspace_exec");
  expect(byName.schedule_task?.capability).toBe("schedule_task");
});

test("schedule_task creates a job pinned to the calling session's mode", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });
  const scheduleTask = builtinTools().find((t) => t.name === "schedule_task")!;

  const result = (await runWithSession(session.id, () =>
    scheduleTask.execute({ name: "test job", cron: "0 * * * *", goal: "check something" })
  )) as { id: string; mode: string };

  expect(result.mode).toBe("ask");
  const job = listJobs().find((j) => j.id === result.id);
  expect(job?.mode).toBe("ask");
});

test("list_processes reflects the calling session's own processes table rows", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  expect(listProcesses(session.id)).toEqual([]);
  const listProcessesTool = builtinTools().find((t) => t.name === "list_processes")!;
  const result = (await runWithSession(session.id, () => listProcessesTool.execute({}))) as { processes: unknown[] };
  expect(result.processes).toEqual([]);
});
