import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store/index.ts";
import { createTasks } from "../src/tasks/index.ts";
import { createRunner } from "../src/runner/index.ts";
import { createApi } from "../src/http/index.ts";
import { fakeModel } from "../src/adapters/fake/model.ts";

test("a state-changing request from another origin is refused; the same origin is accepted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-next-"));
  const store = createStore(join(dir, "cortex.db"));
  const model = fakeModel([]);
  const runner = createRunner({ store, model, bootId: "b", onDelta: () => {} });
  const api = createApi({ store, tasks: createTasks({ store, onQueued: (r) => runner.start(r) }), runner, model, deltas: new Map(), onDelta: new Set() });
  const post = (origin: string) =>
    api.request("http://cortex.local/api/tasks", { method: "POST", headers: { host: "cortex.local", origin, "content-type": "text/plain" }, body: JSON.stringify({ model: "fake" }) });
  expect((await post("https://evil.example")).status).toBe(403);
  expect((await post("http://cortex.local")).status).toBe(201);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
