import { websocket } from "hono/bun";
import { MAX_UPLOAD_BYTES } from "@cortex/shared";
import app from "./index.ts";
import { loadConfig } from "./config/load.ts";

// index.ts's own top-level code (migrate/bootstrapAuth/scheduler/etc.) has
// already run by the time this import resolves — this file only starts the
// HTTP listener, deliberately last.
const cfg = await loadConfig();
const port = Number(process.env.PORT ?? cfg.web?.port ?? 8102);
const hostname = process.env.HOST ?? cfg.web?.host ?? "0.0.0.0";

// Static file serving for the web/ SPA build is added later in Phase 9. For
// now this just serves the Hono API/SSE routes.
//
// idleTimeout: Bun.serve's default (10s) kills long-lived SSE connections
// the moment they go quiet between events — caught via real browser testing
// as ERR_INCOMPLETE_CHUNKED_ENCODING on the client. 0 disables the timeout;
// SSE connections are meant to stay open indefinitely.
//
// websocket: hono/bun's handler for routes/browserWs.ts's upgradeWebSocket
// route (real-browser mode's live-view proxy) — Bun.serve needs this passed
// explicitly, separate from the fetch handler, to actually perform upgrades.
//
// maxRequestBodySize: Bun's 128MB default would refuse uploads before the route sees them.
Bun.serve({ port, hostname, fetch: app.fetch, websocket, idleTimeout: 0, maxRequestBodySize: MAX_UPLOAD_BYTES + 1_000_000 });

console.log(`app listening on ${hostname}:${port}`);
