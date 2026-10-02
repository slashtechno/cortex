// list_processes returns only the calling session's own process records.
import { expect, test } from "bun:test";
import { findTool, makeSession } from "../helpers/fixtures.ts";

const { builtinTools } = await import("../../src/tools/index.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { recordProcess } = await import("../../src/db/processes.ts");

test("list_processes returns the calling session's processes and not another session's", async () => {
  const mine = makeSession();
  const other = makeSession();
  recordProcess(mine.id, crypto.randomUUID(), 111, "sleep 1");
  recordProcess(other.id, crypto.randomUUID(), 222, "sleep 2");

  const tool = findTool(builtinTools(), "list_processes");
  const result = (await runWithSession(mine.id, () => tool.execute({}))) as { processes: { command: string }[] };

  expect(result.processes.map((p) => p.command)).toEqual(["sleep 1"]);
});
