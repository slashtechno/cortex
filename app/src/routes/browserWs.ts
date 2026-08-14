// Live-view proxy: the frontend opens one WebSocket to this app
// (cookie-authenticated, same-origin, like every other /api route), and
// this pipes bytes to/from agent-browser's own local stream server — the
// client never needs to know that port or reach it directly. Works for
// either browser mode (browserModeFor) — real-browser sessions can use it
// too, but it's mainly what powers browser_request_takeover's live view +
// remote click/type for the isolated-Chromium case, where the human has no
// other way to see or touch the agent's browser.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { getSession } from "../db/sessions.ts";
import { browserModeFor } from "../permissions/modes.ts";
import { ensureStream } from "../browser/agentBrowser.ts";

export const browserWsRoutes = new Hono();

// CSWSH guard: browsers don't apply same-origin policy to the WS handshake
// itself (unlike fetch/XHR), so a page on any other origin could open this
// socket and ride the visitor's cookie — this is the video feed of the
// user's own logged-in browser, worth the same check auth/store.ts's
// session cookie otherwise only gets from SameSite. Allowed if the request
// is same-origin (Origin's host == Host — the prod/Caddy shape) OR if
// Origin matches WEB_ORIGIN (the dev shape: web on :5173, app on :8102,
// intentionally cross-origin — same env var index.ts's CORS middleware
// already uses for exactly this split).
browserWsRoutes.use("/browser/ws", async (c, next) => {
  const origin = c.req.header("origin");
  const host = c.req.header("host");
  if (!origin || !host) return c.text("origin not allowed", 403);
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return c.text("origin not allowed", 403);
  }
  const devOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";
  if (originHost !== host && origin !== devOrigin) return c.text("origin not allowed", 403);
  await next();
});

browserWsRoutes.get(
  "/browser/ws",
  upgradeWebSocket((c) => {
    const sessionId = c.req.query("session") ?? "";
    let upstream: WebSocket | null = null;

    return {
      onOpen: async (_evt, ws: WSContext) => {
        const session = getSession(sessionId);
        if (!session) {
          ws.send(JSON.stringify({ error: "unknown session" }));
          ws.close(1008, "not found");
          return;
        }
        try {
          const status = await ensureStream(sessionId, browserModeFor(sessionId));
          const port = status.port;
          if (!port) {
            ws.send(JSON.stringify({ error: "agent-browser did not report a stream port" }));
            ws.close(1011, "no stream port");
            return;
          }
          upstream = new WebSocket(`ws://127.0.0.1:${port}`);
          upstream.binaryType = "arraybuffer";
          upstream.onmessage = (evt) => ws.send(evt.data as string | ArrayBuffer);
          upstream.onclose = () => ws.close();
          upstream.onerror = () => {
            ws.send(JSON.stringify({ error: "upstream browser stream connection failed" }));
            ws.close(1011, "upstream error");
          };
        } catch (err) {
          ws.send(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          ws.close(1011, "stream setup failed");
        }
      },
      onMessage: (evt) => {
        // Pass through control messages (clicks/keys/coordinates) the
        // frontend viewer sends — agent-browser's stream protocol owns
        // their shape, this is a transparent proxy on purpose.
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(evt.data as string | ArrayBuffer);
      },
      onClose: () => {
        upstream?.close();
        upstream = null;
      },
    };
  })
);
