// Composition root: reads config, builds adapters and modules, serves. The only file that imports adapters.
import type { Delta } from "@cortex/shared";
import { createStore } from "./store/index.ts";
import { createTasks } from "./tasks/index.ts";
import { createRunner } from "./runner/index.ts";
import { createApi } from "./http/index.ts";
import { ollama } from "./adapters/ollama/index.ts";

const env = (k: string, d: string) => process.env[k] || d;
const dataDir = env("CORTEX_DATA", new URL("../../data", import.meta.url).pathname);
const port = Number(env("CORTEX_PORT", "8792"));
const hostname = env("CORTEX_BIND", "127.0.0.1");
// Hostnames the API answers to; add the names a proxy or tunnel uses, comma-separated.
const hosts = new Set(["localhost", "127.0.0.1", "[::1]", ...env("CORTEX_HOSTS", "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)]);

const store = createStore(`${dataDir}/cortex.db`);
const model = ollama({ url: env("CORTEX_OLLAMA_URL", "http://localhost:11434"), numCtx: Number(env("CORTEX_NUM_CTX", "16384")), keepAlive: env("CORTEX_KEEP_ALIVE", "15m") });

const deltas = new Map<string, Delta>();
const deltaListeners = new Set<(taskId: string, d: Delta | null) => void>();
const onDelta = (taskId: string, d: Delta | null) => {
  if (d) deltas.set(taskId, d);
  else deltas.delete(taskId);
  for (const l of deltaListeners) l(taskId, d);
};

const runner = createRunner({ store, model, bootId: Bun.randomUUIDv7(), onDelta });
const tasks = createTasks({ store, onQueued: (run) => runner.start(run) });
const api = createApi({ hosts, store, tasks, runner, model, deltas, onDelta: deltaListeners });

runner.resume();
const server = Bun.serve({ hostname, port, idleTimeout: 0, fetch: api.fetch });
console.log(`core listening on ${hostname}:${server.port}, data in ${dataDir}`);

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    server.stop(true);
    store.close();
    process.exit(0);
  });
