// Live-view proxy: the frontend opens one WebSocket to this app, cookie-authenticated, and
// this pipes bytes to/from agent-browser's own local stream server so the client never needs
// to know that port. Mainly powers browser_request_takeover's live view + remote click/type.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { getSession } from "../db/sessions.ts";
import { browserModeFor } from "../permissions/tiers.ts";
import { ensureStream } from "../browser/agentBrowser.ts";

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const browserWsRoutes = new Hono()
  // CSWSH guard: browsers don't apply same-origin policy to the WS handshake itself, so a page
  // on any other origin could open this socket and ride the visitor's cookie. Allowed if
  // same-origin (prod/Caddy shape) or Origin matches WEB_ORIGIN (dev's cross-origin :5173/:8102 split).
  .use("/browser/ws", async (c, next) => {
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
  })
  .get(
    "/browser/ws",
    upgradeWebSocket((c) => {
    const sessionId = c.req.query("session") ?? "";
    let upstream: WebSocket | null = null;

    return {
      onOpen: async (_evt, ws: WSContext) => {
        const session = getSession(sessionId);
        if (!session) {
          ws.send(JSON.stringify({ type: "error", error: "unknown session" }));
          ws.close(1008, "not found");
          return;
        }
        try {
          const status = await ensureStream(sessionId, browserModeFor(sessionId));
          const port = status.port;
          if (!port) {
            ws.send(JSON.stringify({ type: "error", error: "agent-browser did not report a stream port" }));
            ws.close(1011, "no stream port");
            return;
          }
          upstream = new WebSocket(`ws://127.0.0.1:${port}`);
          upstream.binaryType = "arraybuffer";
          upstream.onmessage = (evt) => ws.send(evt.data as string | ArrayBuffer);
          upstream.onclose = () => ws.close();
          upstream.onerror = () => {
            ws.send(JSON.stringify({ type: "error", error: "upstream browser stream connection failed" }));
            ws.close(1011, "upstream error");
          };
        } catch (err) {
          ws.send(JSON.stringify({ type: "error", error: err instanceof Error ? err.message : String(err) }));
          ws.close(1011, "stream setup failed");
        }
      },
      onMessage: (evt) => {
        // Transparent proxy on purpose — agent-browser's stream protocol owns the message shape.
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(evt.data as string | ArrayBuffer);
      },
      onClose: () => {
        upstream?.close();
        upstream = null;
      },
    };
  })
  );
