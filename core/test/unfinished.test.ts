// A run that breaks off: a passing failure is sent again by itself, and a failed or stopped run goes on from where it ended.
import { expect, test } from "bun:test";
import type { Delta } from "@cortex/shared";
import { asked, rig, settled, users } from "./helpers.ts";

const read = { text: "", calls: [{ tool: "read", args: { path: "notes.txt" } }] };

test("a busy server and a dropped reply are tried again; the reply is whole and the wait is shown", async () => {
  const deltas: (Delta | null)[] = [];
  await using r = rig([{ text: "", error: "overloaded", status: 503 }, { text: "half an answer", dropped: true }, { text: "whole" }], {
    retry: { retries: 2, minTimeout: 0 },
    onDelta: (_, d) => deltas.push(d),
  });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await settled(r.store, t.id);
  expect(v.items.map((i) => (i.kind === "assistant" ? i.text : i.kind))).toEqual(["user", "whole"]);
  expect(deltas.flatMap((d) => (d?.retrying ? [[d.retrying.error, d.text]] : []))).toEqual([
    ["overloaded", ""],
    ["The connection dropped", ""],
  ]);
});

test("a refused request fails at once, and stopping ends the wait before another try", async () => {
  await using r = rig(
    [
      { text: "", error: "bad key", status: 401 },
      { text: "", error: "overloaded", status: 503 },
    ],
    { retry: { retries: 1, minTimeout: 60_000 } },
  );
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  expect((await settled(r.store, t.id)).status).toBe("error");
  r.send(t.id, "again");
  await asked(r.model, 2);
  r.runner.stop(t.id);
  expect(await settled(r.store, t.id)).toMatchObject({ status: "idle", unfinished: true });
  expect(r.model.requests).toHaveLength(2);
});

const down = { text: "", error: "overloaded", status: 503 };

test("a server that stays down fails the run with its own error once the tries are spent", async () => {
  await using r = rig([down, down, down], { retry: { retries: 2, minTimeout: 0 } });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await settled(r.store, t.id);
  expect(v).toMatchObject({ status: "error", unfinished: true });
  expect(v.items.at(-1)).toMatchObject({ kind: "error", text: "overloaded" });
  expect(r.model.requests).toHaveLength(3);
});

test("a compaction inside a run shows its wait and goes on", async () => {
  const deltas: (Delta | null)[] = [];
  await using r = rig([{ text: "first", usage: { input: 30_000 } }, down, { text: "- summary" }, { text: "second" }], {
    retry: { retries: 1, minTimeout: 0 },
    onDelta: (_, d) => deltas.push(d),
  });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await settled(r.store, t.id);
  r.send(t.id, "more");
  expect((await settled(r.store, t.id)).items.map((i) => i.kind)).toEqual(["user", "assistant", "user", "compact", "assistant"]);
  const shown = deltas.findIndex((d) => d?.retrying);
  expect(deltas[shown + 1]).toBeNull();
});

test("resuming a failed run keeps the work before it; a second tap while it runs does nothing", async () => {
  let release!: () => void;
  // The failure comes after part of a reply, which alone would read as an answer that needs nothing more.
  await using r = rig([read, { text: "half an answer", dropped: true }, { text: "the rest", gate: new Promise((ok) => (release = ok)) }]);
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.box.files.set(`projects/home/${t.id}/notes.txt`, "hello");
  r.send(t.id, "go");
  expect(await settled(r.store, t.id)).toMatchObject({ status: "error", unfinished: true });
  r.tasks.resume(t.id);
  await asked(r.model, 3);
  r.tasks.resume(t.id);
  release();
  const v = await settled(r.store, t.id);
  expect(v.unfinished).toBe(false);
  expect(v.items.map((i) => i.kind)).toEqual(["user", "tool", "assistant", "error", "notice", "assistant"]);
  expect(r.model.requests[2]!.messages.some((m) => m.role === "tool" && m.text === "hello")).toBe(true);
  expect(users(r.model.requests[2]!)).toHaveLength(2);
});
