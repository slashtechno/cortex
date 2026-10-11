// Live-view proxy: the browser opens one cookie-authenticated WebSocket to this app, which pipes
// it to agent-browser's local stream server so the client never needs that port. Also reports whether the real browser answers.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { getSession } from "../db/sessions.ts";
import { browserModeFor } from "../browser/mode.ts";
import { ensureStream } from "../browser/agentBrowser.ts";
import { probeRealBrowser } from "../browser/probe.ts";
import { errorMessage } from "./validate.ts";
import { wsOriginGuard } from "./originGuard.ts";

export const browserWsRoutes = new Hono()
  .get("/browser/real", async (c) => c.json(await probeRealBrowser()))
  .use("/browser/ws", wsOriginGuard)
  .get(
    "/browser/ws",
    upgradeWebSocket((c) => {
      const sessionId = c.req.query("session") ?? "";
      let upstream: WebSocket | null = null;
      let closed = false;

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
            if (closed) return;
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
            ws.send(JSON.stringify({ type: "error", error: errorMessage(err) }));
            ws.close(1011, "stream setup failed");
          }
        },
        // agent-browser's stream protocol owns the message shape, so frames pass through untouched.
        onMessage: (evt) => {
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(evt.data as string | ArrayBuffer);
        },
        onClose: () => {
          closed = true;
          upstream?.close();
          upstream = null;
        },
      };
    })
  );
