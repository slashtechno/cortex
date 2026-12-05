import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replay } from "@cortex/shared";
import { createStore, type Store } from "../src/store/index.ts";
import { createTasks } from "../src/tasks/index.ts";
import { createRunner } from "../src/runner/index.ts";
import { fakeModel, type FakeReply } from "../src/adapters/fake/model.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(replies: FakeReply[], path?: string) {
  const dir = path ?? mkdtempSync(join(tmpdir(), "cortex-next-"));
  if (!path) dirs.push(dir);
  const store = createStore(join(dir, "cortex.db"));
  const model = fakeModel(replies);
  const runner = createRunner({ store, model, bootId: Bun.randomUUIDv7(), onDelta: () => {} });
  const tasks = createTasks({ store, onQueued: (run) => runner.start(run) });
  return { dir, store, model, tasks, runner };
}

const idle = async (store: Store, taskId: string) => {
  for (let i = 0; i < 200; i++) {
    if (!store.liveRun(taskId)) return replay(store.events(taskId));
    await Bun.sleep(5);
  }
  throw new Error("run did not finish");
};

test("a message gets one reply, and a resent request id is ignored", async () => {
  const { store, tasks, model } = setup([{ text: "hello there" }]);
  const t = store.createTask({ model: "fake" });
  tasks.submit(t.id, { text: "hi", requestId: "req-00001" });
  tasks.submit(t.id, { text: "hi", requestId: "req-00001" });
  const v = await idle(store, t.id);
  expect(v.items).toMatchObject([{ kind: "user", text: "hi" }, { kind: "assistant", text: "hello there" }]);
  expect(model.requests[0]!.messages.map((m) => m.role)).toEqual(["system", "user"]);
  expect(model.requests[0]!.messages[1]).toMatchObject({ text: "hi" });
  expect(model.requests[0]!.messages[0]!.role === "system" && model.requests[0]!.messages[0]!.text).not.toMatch(/\byou are\b/i);
});

test("a message sent mid-run is answered before the run ends", async () => {
  let release!: () => void;
  const { store, tasks, model } = setup([{ text: "first answer", gate: new Promise((r) => (release = r)) }, { text: "second answer" }]);
  const t = store.createTask({ model: "fake" });
  tasks.submit(t.id, { text: "one", requestId: "req-00001" });
  await Bun.sleep(10);
  tasks.submit(t.id, { text: "two", requestId: "req-00002" });
  release();
  const v = await idle(store, t.id);
  expect(v.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind))).toEqual(["one", "two", "first answer", "second answer"]);
  expect(model.requests).toHaveLength(2);
});

test("stop ends the run with a visible notice", async () => {
  const { store, tasks, runner } = setup([{ text: "never finishes", gate: new Promise(() => {}) }]);
  const t = store.createTask({ model: "fake" });
  tasks.submit(t.id, { text: "go", requestId: "req-00001" });
  await Bun.sleep(10);
  runner.stop(t.id);
  const v = await idle(store, t.id);
  expect(v.status).toBe("idle");
  expect(v.items.at(-1)).toMatchObject({ kind: "notice", text: "Stopped." });
});

test("a run cut off by a crash is resumed by the next process and completes", async () => {
  const first = setup([{ text: "lost", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.tasks.submit(t.id, { text: "survive this", requestId: "req-00001" });
  await Bun.sleep(10);
  first.store.close(); // the process dies; its run is still marked running

  const second = setup([{ text: "answered after restart" }], first.dir);
  dirs.push(first.dir);
  second.runner.resume();
  const v = await idle(second.store, t.id);
  expect(second.model.requests[0]!.messages.some((m) => m.role === "user" && m.text === "survive this")).toBe(true);
  expect(v.items).toMatchObject([{ kind: "user", text: "survive this" }, { kind: "assistant", text: "answered after restart" }]);
  expect(v.status).toBe("idle");
});

test("deleting a task during a run removes every row it owned", async () => {
  const { store, tasks, runner } = setup([{ text: "x", gate: new Promise(() => {}) }]);
  const t = store.createTask({ model: "fake" });
  tasks.submit(t.id, { text: "go", requestId: "req-00001" });
  await Bun.sleep(10);
  runner.remove(t.id);
  await Bun.sleep(10);
  for (const table of ["tasks", "runs", "events", "request_ids"])
    expect(store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n).toBe(0);
});
