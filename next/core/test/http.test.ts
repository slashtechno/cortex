import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store/index.ts";
import { createTasks } from "../src/tasks/index.ts";
import { createRunner } from "../src/runner/index.ts";
import { createApi } from "../src/http/index.ts";
import { fakeModel } from "../src/adapters/fake/model.ts";

test("only known hosts are served, and state-changing requests need a known origin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cortex-next-"));
  const store = createStore(join(dir, "cortex.db"));
  const model = fakeModel([]);
  const runner = createRunner({ store, model, bootId: "b", onDelta: () => {} });
  const api = createApi({ hosts: new Set(["cortex.local", "localhost"]), store, tasks: createTasks({ store, onQueued: (r) => runner.start(r) }), runner, model, deltas: new Map(), onDelta: new Set() });
  const post = (origin: string) =>
    api.request("http://cortex.local/api/tasks", { method: "POST", headers: { host: "cortex.local", origin, "content-type": "text/plain" }, body: JSON.stringify({ model: "fake" }) });
  expect((await post("https://evil.example")).status).toBe(403);
  expect((await post("http://cortex.local")).status).toBe(201);
  // A rebinding page: its own name in both Host and Origin, resolved to this machine.
  const rebound = await api.request("http://attacker.example/api/tasks", { headers: { host: "attacker.example:8792" } });
  expect(rebound.status).toBe(421);
  expect((await api.request("http://localhost/api/health", { headers: { host: "localhost:5173" } })).status).toBe(200);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
