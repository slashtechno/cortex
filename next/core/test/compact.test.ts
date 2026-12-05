// Compaction: everything before the latest turn becomes one summary; the latest turn is sent as it was.
import { expect, test } from "bun:test";
import { rig, settled } from "./helpers.ts";

test("compact summarizes earlier turns into a context.set and keeps the latest turn", async () => {
  const r = rig([{ text: "a1" }, { text: "a2" }, { text: "- asked one, answered a1" }, { text: "a3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  await settled(r.store, t.id);

  expect(await r.runner.compact(t.id)).toEqual({ compacted: true });
  const summaryRequest = r.model.requests[2]!;
  expect(summaryRequest.tools).toEqual([]);
  expect(summaryRequest.messages.map((m) => m.text)).toContain("one");
  expect(summaryRequest.messages.map((m) => m.text)).not.toContain("two");
  const ctx = r.store.events(t.id).findLast((e) => e.type === "context.set")!;
  expect(ctx.type === "context.set" && ctx.data).toMatchObject({ summary: "- asked one, answered a1", tools: expect.any(Array) });

  r.send(t.id, "three");
  const v = await settled(r.store, t.id);
  const sent = r.model.requests[3]!.messages;
  expect(sent.map((m) => m.role)).toEqual(["system", "user", "user", "assistant", "user"]);
  expect(sent[1]!.text).toContain("asked one");
  expect(sent.slice(2).map((m) => m.text)).toEqual(["two", "a2", "three"]);
  expect(v.items.some((i) => i.kind === "compact")).toBe(true);

  // Again right away: only the latest turn is left.
  expect(await r.runner.compact(t.id)).toEqual({ compacted: true });
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false, reason: expect.stringContaining("Nothing to compact") });
  r.close();
});

test("compact says so when there is nothing to summarize, and refuses while a run is live", async () => {
  const r = rig([{ text: "a1" }, { text: "x", gate: new Promise(() => {}) }]);
  const t = r.store.createTask({ model: "fake" });
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false });
  r.send(t.id, "two");
  await Bun.sleep(10);
  expect(await r.runner.compact(t.id).catch((e) => e.message)).toContain("running");
  r.close();
});
