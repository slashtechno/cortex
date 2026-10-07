// Human terminal into a session's exec sandbox: a cookie-authenticated WebSocket proxied to the
// exec container's PTY. This is the user acting directly, so tool-call permission checks do not
// apply; only the PTY's own network calls go through the egress proxy.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { getSession } from "../db/sessions.ts";
import { ensureSandbox, sandboxUrl, pinForTerminal, scheduleTerminalRelease, releaseTerminalPinNow, destroySandboxUnlessPinned } from "../sandbox/manager.ts";
import { withEgressProxyEnv, authHeader } from "../execRpc/client.ts";
import { errorMessage } from "./validate.ts";
import { wsOriginGuard } from "./wsOriginGuard.ts";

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
            pinForTerminal(sessionId);
            await ensureSandbox(sessionId);
            if (closed) return;
            const url = sandboxUrl(sessionId);
            if (!url) throw new Error("sandbox failed to start");
            // Bun's WebSocket accepts a non-standard `headers` option; the DOM typings don't know it.
            upstream = new WebSocket(
              `${url.replace(/^http/, "ws")}/terminal/ws?session=${encodeURIComponent(sessionId)}`,
              { headers: authHeader() } as any
            );
            upstream.binaryType = "arraybuffer";
            upstream.onopen = () => {
              // exec reuses the session's existing PTY if one is running, so this is safe on every connect.
              upstream?.send(
                JSON.stringify({ type: "init", cwd: "/workspace", cols, rows, env: withEgressProxyEnv(sessionId, undefined) })
              );
            };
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
          closed = true;
          upstream?.close();
          upstream = null;
          // A no-op when POST /terminal/close already dropped the pin.
          scheduleTerminalRelease(sessionId);
        },
      };
    })
  )
  // Kills the shell and drops the pin now. A session that is not RUNNING has nothing else keeping
  // its sandbox up, so it is torn down too.
  .post("/sessions/:id/terminal/close", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    releaseTerminalPinNow(id);
    const url = sandboxUrl(id);
    if (url) {
      await fetch(`${url}/terminal/close?session=${encodeURIComponent(id)}`, {
        method: "POST",
        headers: authHeader(),
      }).catch(() => {});
    }
    if (session.status !== "RUNNING") {
      await destroySandboxUnlessPinned(id, "terminal closed").catch((err) =>
        console.error(`Session ${id}: failed to tear down sandbox on terminal close:`, err)
      );
    }
    return c.json({ closed: true });
  });
