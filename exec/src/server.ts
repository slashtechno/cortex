import { readFileSync } from "node:fs";
import { websocket } from "hono/bun";

// The token comes from the environment, or from a file the app writes (docker-compose mounts it read-only).
// The app creates it on its first boot, so the box waits for it instead of failing.
const tokenFile = process.env.EXEC_TOKEN_FILE;
if (!process.env.EXEC_TOKEN && tokenFile) {
  const deadline = Date.now() + 120_000;
  while (!process.env.EXEC_TOKEN && Date.now() < deadline) {
    try {
      process.env.EXEC_TOKEN = readFileSync(tokenFile, "utf-8").trim();
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

if (!process.env.EXEC_TOKEN) {
  throw new Error(
    "EXEC_TOKEN not set; refusing to start unauthenticated. This service accepts arbitrary shell commands; " +
      "every caller must present it as `Authorization: Bearer <EXEC_TOKEN>`."
  );
}

const { default: app } = await import("./index.ts");

const port = Number(process.env.PORT ?? 8104);
// idleTimeout: 0 because Bun's 10s default would kill a long, quiet /exec stream (e.g. a slow build).
// `websocket` is required separately from `fetch` for /terminal/ws upgrades.
// maxRequestBodySize: only `app` reaches this port, and it passes the size cap with each upload.
Bun.serve({ port, fetch: app.fetch, websocket, idleTimeout: 0, maxRequestBodySize: Number.MAX_SAFE_INTEGER });
console.log(`box listening on :${port}`);
