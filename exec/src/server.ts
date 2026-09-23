import { websocket } from "hono/bun";
import app from "./index.ts";

const port = Number(process.env.PORT ?? 8104);
// idleTimeout: 0 — /run streams a command's output for as long as it takes;
// Bun.serve's 10s default would kill a long, quiet-stdout command (e.g. a
// slow build step) exactly like it killed app's SSE connections (see
// app/src/server.ts's comment — same bug, same fix, caught via real testing).
//
// websocket: hono/bun's handler for /terminal/ws (terminal.ts's human-facing PTY) — Bun.serve
// needs this passed explicitly, separate from the fetch handler, to actually perform upgrades.
Bun.serve({ port, fetch: app.fetch, websocket, idleTimeout: 0 });
console.log(`exec listening on :${port}`);
