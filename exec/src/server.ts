import app from "./index.ts";

const port = Number(process.env.PORT ?? 8104);
// idleTimeout: 0 — /run streams a command's output for as long as it takes;
// Bun.serve's 10s default would kill a long, quiet-stdout command (e.g. a
// slow build step) exactly like it killed app's SSE connections (see
// app/src/server.ts's comment — same bug, same fix, caught via real testing).
Bun.serve({ port, fetch: app.fetch, idleTimeout: 0 });
console.log(`exec listening on :${port}`);
