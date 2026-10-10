// Human terminal into the box: a cookie-authenticated WebSocket proxied to the box daemon's PTY, started in the
// chat's folder. This is the user acting directly, so approvals do not apply.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { boxUrl } from "../box/url.ts";
import { getSession } from "../db/sessions.ts";
import { chatDir } from "../workspace/layout.ts";
import { errorMessage } from "./validate.ts";
import { wsOriginGuard } from "./originGuard.ts";

const authHeader = () => ({ Authorization: `Bearer ${process.env.EXEC_TOKEN ?? ""}` });

function clampDimension(raw: string | undefined, fallback: number): number {
  const n = Math.trunc(Number(raw ?? fallback)) || fallback;
  return Math.min(500, Math.max(1, n));
}

export const terminalWsRoutes = new Hono()
  .use("/sessions/:id/terminal/ws", wsOriginGuard)
  .get(
    "/sessions/:id/terminal/ws",
    upgradeWebSocket((c) => {
      const sessionId = c.req.param("id") ?? "";
      const cols = clampDimension(c.req.query("cols"), 80);
      const rows = clampDimension(c.req.query("rows"), 24);
      let upstream: WebSocket | null = null;

      return {
        onOpen: (_evt, ws: WSContext) => {
          if (!getSession(sessionId)) {
            ws.send(JSON.stringify({ type: "error", error: "unknown session" }));
            ws.close(1008, "not found");
            return;
          }
          try {
            // Bun's WebSocket accepts a non-standard `headers` option; the DOM typings don't know it.
            upstream = new WebSocket(`${boxUrl().replace(/^http/, "ws")}/terminal/ws?session=${encodeURIComponent(sessionId)}`, {
              headers: authHeader(),
            } as any);
            upstream.binaryType = "arraybuffer";
            // The box reuses the chat's shell if one is running, so this is safe on every connect.
            upstream.onopen = () => upstream?.send(JSON.stringify({ type: "init", cwd: chatDir(sessionId), cols, rows }));
            upstream.onmessage = (evt) => ws.send(evt.data as string | ArrayBuffer);
            upstream.onclose = () => ws.close();
            upstream.onerror = () => {
              ws.send(JSON.stringify({ type: "error", error: "upstream terminal connection failed" }));
              ws.close(1011, "upstream error");
            };
          } catch (err) {
            ws.send(JSON.stringify({ type: "error", error: errorMessage(err) }));
            ws.close(1011, "terminal setup failed");
          }
        },
        // Input bytes and resize frames pass through; exec/src/terminal.ts owns the protocol.
        onMessage: (evt) => {
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(evt.data as string | ArrayBuffer);
        },
        onClose: () => {
          upstream?.close();
          upstream = null;
        },
      };
    })
  )
  // Kills the shell now.
  .post("/sessions/:id/terminal/close", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    await fetch(`${boxUrl()}/terminal/close?session=${encodeURIComponent(id)}`, { method: "POST", headers: authHeader() }).catch(() => {});
    return c.json({ closed: true });
  });
