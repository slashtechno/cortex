// A core wired to the fake model and the fake box, on a temp data folder.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replay, type TaskView } from "@cortex/shared";
import { createStore, type Store } from "../src/store/index.ts";
import { createTasks } from "../src/tasks/index.ts";
import { createRunner } from "../src/runner/index.ts";
import { createApi } from "../src/http/index.ts";
import { builtinTools } from "../src/tools/index.ts";
import { fakeModel, type FakeReply } from "../src/adapters/fake/model.ts";
import { fakeBox, type FakeExec } from "../src/adapters/fake/box.ts";

export const tempDir = () => mkdtempSync(join(tmpdir(), "cortex-next-"));
export const cleanup = (dir: string) => rmSync(dir, { recursive: true, force: true });

export function rig(replies: FakeReply[], o: { dir?: string; exec?: FakeExec } = {}) {
  const dir = o.dir ?? tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const model = fakeModel(replies);
  const box = fakeBox(o.exec);
  const runner = createRunner({ store, model, box, tools: builtinTools(), bootId: Bun.randomUUIDv7(), onDelta: () => {} });
  const tasks = createTasks({ store, onQueued: (run) => runner.start(run) });
  const api = createApi({ hosts: new Set(["localhost"]), store, tasks, runner, model, box, deltas: new Map(), onDelta: new Set(), passwordFile: join(dir, "initial-password") });
  const send = (taskId: string, text: string) => tasks.submit(taskId, { text, requestId: crypto.randomUUID() });
  return { dir, store, model, box, runner, tasks, api, send, close: () => (store.close(), o.dir ? undefined : cleanup(dir)) };
}

export const view = (store: Store, taskId: string) => replay(store.events(taskId));

export async function until(store: Store, taskId: string, ok: (v: TaskView) => boolean, what = "the expected state"): Promise<TaskView> {
  for (let i = 0; i < 400; i++) {
    const v = view(store, taskId);
    if (ok(v)) return v;
    await Bun.sleep(5);
  }
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view(store, taskId).items.map((i) => i.kind + ("state" in i ? `:${i.state}` : "")))}`);
}

export const settled = (store: Store, taskId: string) => until(store, taskId, (v) => !store.liveRun(taskId) && v.status !== "running", "the run to end");
export const waiting = (store: Store, taskId: string) => until(store, taskId, (v) => v.status === "waiting", "an approval");

export const pendingAction = (v: TaskView) => {
  const t = v.items.find((i) => i.kind === "tool" && i.state === "waiting");
  if (t?.kind !== "tool" || !t.actionId) throw new Error("no pending action");
  return t.actionId;
};
