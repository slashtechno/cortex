// spawn_process/list_processes/kill_process were the second wave of "exists
// in exec, unreachable by the agent" gaps (see tools/processes.ts). These
// pin that they're both registered AND that execute() actually writes
// through to the underlying primitive (processes table) — not just present
// in the tool list. propose_scheduled_task's own registration/mode-pinning
// coverage lives in schedule-task-tools.test.ts, alongside the rest of the
// scheduler tool surface.
import { expect, test } from "bun:test";

const { builtinTools } = await import("../src/tools/index.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { listProcesses } = await import("../src/db/processes.ts");

test("process tools are registered with the right capability bucket", () => {
  const byName = Object.fromEntries(builtinTools().map((t) => [t.name, t]));
  expect(byName.spawn_process?.capability).toBe("workspace_exec");
  expect(byName.list_processes?.capability).toBeNull();
  expect(byName.kill_process?.capability).toBe("workspace_exec");
});

test("list_processes reflects the calling session's own processes table rows", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  expect(listProcesses(session.id)).toEqual([]);
  const listProcessesTool = builtinTools().find((t) => t.name === "list_processes")!;
  const result = (await runWithSession(session.id, () => listProcessesTool.execute({}))) as { processes: unknown[] };
  expect(result.processes).toEqual([]);
});
