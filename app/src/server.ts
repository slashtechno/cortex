import app from "./index.ts";

const port = Number(process.env.PORT ?? 8102);

// Static file serving for the web/ SPA build is added later in Phase 9. For
// now this just serves the Hono API/SSE routes.
//
// idleTimeout: Bun.serve's default (10s) kills long-lived SSE connections
// the moment they go quiet between events — caught via real browser testing
// as ERR_INCOMPLETE_CHUNKED_ENCODING on the client. 0 disables the timeout;
// SSE connections are meant to stay open indefinitely.
Bun.serve({ port, fetch: app.fetch, idleTimeout: 0 });

console.log(`app listening on :${port}`);
