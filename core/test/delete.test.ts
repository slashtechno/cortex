// Deleting a task with a 100,000-event log is fast and leaves no rows behind.
import { expect, test } from "bun:test";
import { rig } from "./helpers.ts";

test("a 100,000-event task deletes in one fast cascade", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const run = r.store.queueRun(t.id, "message");
  r.store.tx(() => {
    for (let i = 0; i < 100_000; i++) r.store.append(t.id, "notice", { source: "system", text: `line ${i}` }, i % 1000 === 0 ? run.id : null);
  });
  r.store.createAction({ taskId: t.id, runId: run.id, callId: "c", tool: "bash", args: {}, seq: 1, reason: "test" });
  expect(r.store.db.query<{ n: number }, []>("SELECT count(*) AS n FROM events").get()!.n).toBe(100_000);
  const t0 = performance.now();
  await r.lifecycle.delete({ tasks: [t.id] });
  const ms = performance.now() - t0;
  for (const table of ["tasks", "runs", "events", "actions", "request_ids"])
    expect([table, r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}${table === "tasks" ? " WHERE kind != 'home'" : ""}`).get()!.n]).toEqual([table, 0]);
  expect(ms).toBeLessThan(1500);
  r.close();
}, 30_000);
