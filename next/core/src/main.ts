// Composition root: reads config, builds adapters and modules, serves. The only file that imports adapters.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Delta } from "@cortex/shared";
import { createStore } from "./store/index.ts";
import { createApi, adminRoutes, proxyCheck } from "./http/index.ts";
import { wireCore } from "./wire.ts";
import { ensurePassword, generateSecret } from "./auth/index.ts";
import { ollama } from "./adapters/ollama/index.ts";
import { boxHttp } from "./adapters/boxHttp/index.ts";

const env = (k: string, d: string) => process.env[k] || d;
const dataDir = env("CORTEX_DATA", new URL("../../data", import.meta.url).pathname);
const port = Number(env("CORTEX_PORT", "8792"));
const hostname = env("CORTEX_BIND", "127.0.0.1");
// Hostnames the API answers to; add the names a proxy or tunnel uses, comma-separated.
const hosts = new Set(["localhost", "127.0.0.1", "[::1]", ...env("CORTEX_HOSTS", "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)]);

const store = createStore(`${dataDir}/cortex.db`);
const passwordFile = `${dataDir}/initial-password`;
if (await ensurePassword(store, passwordFile, process.env.CORTEX_PASSWORD))
  console.log(`core: generated a password in ${passwordFile}; \`cortex password show\` prints it`);

// The box reads the shared token from a file only core writes.
if (!store.home().boxToken) store.setHome({ boxToken: generateSecret(32) });
const tokenFile = env("CORTEX_BOX_TOKEN_FILE", `${dataDir}/box/token`);
mkdirSync(dirname(tokenFile), { recursive: true });
writeFileSync(tokenFile, store.home().boxToken!, { mode: 0o600 });
const box = boxHttp({ url: env("CORTEX_BOX_URL", "http://127.0.0.1:8793"), token: () => store.home().boxToken! });

const model = ollama({ url: env("CORTEX_OLLAMA_URL", "http://localhost:11434"), numCtx: Number(env("CORTEX_NUM_CTX", "16384")), keepAlive: env("CORTEX_KEEP_ALIVE", "15m") });

const deltas = new Map<string, Delta>();
const deltaListeners = new Set<(taskId: string, d: Delta | null) => void>();
const onDelta = (taskId: string, d: Delta | null) => {
  if (d) deltas.set(taskId, d);
  else deltas.delete(taskId);
  for (const l of deltaListeners) l(taskId, d);
};

const core = wireCore({ store, model, box, bootId: Bun.randomUUIDv7(), onDelta });
const api = createApi({
  hosts,
  store,
  ...core,
  model,
  box,
  deltas,
  onDelta: deltaListeners,
  ...(process.env.CORTEX_TRUSTED_PROXY ? { proxy: proxyCheck(process.env.CORTEX_TRUSTED_PROXY), self: proxyCheck(hostname) } : {}),
  secureCookies: process.env.CORTEX_COOKIE_SECURE === "1",
  passwordFile,
});

void core.boot();
const stopTicks = core.startTicks();
const server = Bun.serve({ hostname, port, idleTimeout: 0, fetch: (req, srv) => api.fetch(req, srv) });
console.log(`core listening on ${hostname}:${server.port}, data in ${dataDir}`);
const adminSocket = `${dataDir}/core.sock`;
rmSync(adminSocket, { force: true });
const admin = adminRoutes({ store, passwordFile });
const adminServer = Bun.serve({ unix: adminSocket, fetch: admin.fetch });

// Runs stay marked running; the next boot takes them over.
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopTicks();
    server.stop(true);
    adminServer.stop(true);
    store.close();
    process.exit(0);
  });
