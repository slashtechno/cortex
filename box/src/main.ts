// Starts the box daemon. In the container the root is /work; under `bun run dev` it is a scratch folder on the host.
import { MAX_UPLOAD_BYTES } from "@cortex/shared";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createBoxApp } from "./app.ts";
import { adoptJobs } from "./jobs.ts";
import { skillsWritable } from "./sandbox.ts";

const env = (k: string) => process.env[k] || undefined;
const data = env("CORTEX_DATA") ?? new URL("../../.dev/data", import.meta.url).pathname;
const root = env("BOX_ROOT") ?? join(data, "work");
const tokenFile = env("BOX_TOKEN_FILE") ?? join(data, "box", "token");
const port = Number(env("BOX_PORT") ?? 8793);
const hostname = env("BOX_BIND") ?? "127.0.0.1";

mkdirSync(root, { recursive: true });
const realRoot = realpathSync(root);

// Core writes the token on its first boot, possibly after this starts; read it lazily until it appears.
let token: string | null = env("BOX_TOKEN") ?? null;
const readToken = () => {
  if (token) return token;
  try {
    token = readFileSync(tokenFile, "utf8").trim() || null;
  } catch {}
  return token;
};

await adoptJobs(realRoot);
const app = createBoxApp({ root: realRoot, token: readToken, version: "0.0.0" });
// idleTimeout 0: a quiet, long command must not have its stream cut.
const server = Bun.serve({ hostname, port, idleTimeout: 0, maxRequestBodySize: MAX_UPLOAD_BYTES, fetch: app.fetch });
console.log(`box listening on ${hostname}:${server.port}, root ${realRoot}`);
if (!env("BOX_IN_CONTAINER")) console.log("box: development mode, commands run on this machine with no sandbox");
if (skillsWritable()) console.warn("box: commands can write the skills folder here; only macOS and the container refuse it");
