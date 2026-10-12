// Deleting a conversation leaves nothing of it in the run store, whatever tables Pi Durable has, and never touches another.
import { Database } from "bun:sqlite";
import { afterEach, expect, it } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { callBash, makeRig, MODEL, say, until, type Rig } from "./helpers.ts";

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const settled = (r: Rig, id: string) => until(() => r.runtime.view(id), (v) => v.status !== "RUNNING" && v.items.length > 1, 15000, "the run to settle");

// Rows per table, for every table, so a table added by a Pi Durable upgrade is counted too.
function rowCounts(dir: string): Record<string, number> {
  const db = new Database(join(dir, "runs.db"), { readonly: true });
  try {
    const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    return Object.fromEntries(tables.map((t) => [t.name, db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM "${t.name}"`).get()!.n]));
  } finally {
    db.close();
  }
}
const content = (counts: Record<string, number>) => Object.fromEntries(Object.entries(counts).filter(([name]) => !name.startsWith("durable_")));

it("removes a conversation with a pending approval, its tasks and documents, and leaves another chat whole", async () => {
  rig = await makeRig([callBash("echo hi"), say("first done"), say("second done")]);
  rig.setVerdict(() => ({ run: false, reason: "ask" }));
  const empty = content(rowCounts(rig.dir));
  const a = await rig.runtime.create({ sessionId: "sa", model: MODEL });
  await rig.runtime.submit(a, { text: "run it", requestId: "r1", whenBusy: "queue" });
  const waiting = await settled(rig, a);
  expect(waiting.items.some((i) => i.kind === "approval")).toBe(true);
  const b = await rig.runtime.create({ sessionId: "sb", model: MODEL });
  await rig.runtime.submit(b, { text: "hello", requestId: "r2", whenBusy: "queue" });
  const kept = await settled(rig, b);

  const both = content(rowCounts(rig.dir));
  await rig.runtime.delete(a);
  const afterA = content(rowCounts(rig.dir));
  for (const [table, n] of Object.entries(afterA)) expect(n).toBeLessThan(both[table]!);
  expect((await rig.runtime.view(b)).items).toEqual(kept.items);

  await rig.runtime.delete(b);
  expect(content(rowCounts(rig.dir))).toEqual(empty);
  await rig.runtime.delete(b);

  await rig.restart([]);
  expect(content(rowCounts(rig.dir))).toEqual(empty);
  await expect(rig.runtime.view(a)).rejects.toThrow();
});

it("gives the freed space back to the disk", async () => {
  rig = await makeRig([say("a long answer ".repeat(4000))]);
  const a = await rig.runtime.create({ sessionId: "sa", model: MODEL });
  await rig.runtime.submit(a, { text: "talk", requestId: "r1", whenBusy: "queue" });
  await settled(rig, a);
  await rig.runtime.delete(a);
  const size = () => statSync(join(rig!.dir, "runs.db")).size;
  const before = size();
  await rig.runtime.reclaimSpace();
  expect(size()).toBeLessThan(before);
});
