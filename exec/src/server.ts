import { websocket } from "hono/bun";
import app from "./index.ts";

const port = Number(process.env.PORT ?? 8104);
// idleTimeout: 0 because Bun's 10s default would kill a long, quiet /run stream (e.g. a slow build).
// `websocket` is required separately from `fetch` for /terminal/ws upgrades.
Bun.serve({ port, fetch: app.fetch, websocket, idleTimeout: 0 });
console.log(`exec listening on :${port}`);
