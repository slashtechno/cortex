// Human-facing terminal into a session's exec sandbox — the user acting directly in their own
// session's workspace, not through the agent. Same shape as browserWs.ts (cookie-authed,
// CSWSH-guarded WS-to-WS proxy) but crossing into a DIFFERENT container over the sandbox network,
// the way execRpc/client.ts already addresses it for agent tool calls — not a local subprocess.
//
// Not a model-callable tool, so none of checkPermission/classifyEgress's tool-call gating applies
// to the human's own WS traffic here; only the PTY's own outbound network calls cross the egress
// proxy, same as any other sandbox traffic (see withEgressProxyEnv below).
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { getSession } from "../db/sessions.ts";
import { ensureSandbox, sandboxUrl, pinForTerminal, scheduleTerminalRelease, releaseTerminalPinNow, destroySandboxUnlessPinned } from "../sandbox/manager.ts";
import { withEgressProxyEnv } from "../execRpc/client.ts";

function authHeader(): Record<string, string> {
  const token = process.env.EXEC_TOKEN;
  if (!token) throw new Error("EXEC_TOKEN not set — required to call exec");
  return { Authorization: `Bearer ${token}` };
}

export const terminalWsRoutes = new Hono()
  // CSWSH guard — identical to browserWs.ts's, same reasoning: the WS handshake itself isn't
  // covered by the browser's same-origin policy.
  .use("/sessions/:id/terminal/ws", async (c, next) => {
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
    "/sessions/:id/terminal/ws",
    upgradeWebSocket((c) => {
      const sessionId = c.req.param("id") ?? "";
      const cols = Number(c.req.query("cols") ?? 80) || 80;
      const rows = Number(c.req.query("rows") ?? 24) || 24;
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
            pinForTerminal(sessionId);
            await ensureSandbox(sessionId);
            const url = sandboxUrl(sessionId);
            if (!url) throw new Error("sandbox failed to start");
            // Bun's WebSocket client accepts a non-standard `headers` option for this
            // server-to-server (app -> exec) handshake — confirmed by hand; TS's DOM-derived
            // WebSocket typing only knows the standard `protocols` second argument, hence `any`
            // here instead of a misleading structural type.
            upstream = new WebSocket(
              `${url.replace(/^http/, "ws")}/terminal/ws?session=${encodeURIComponent(sessionId)}`,
              { headers: authHeader() } as any
            );
            upstream.binaryType = "arraybuffer";
            upstream.onopen = () => {
              // Idempotent on exec's side (getOrCreateTerminal returns the existing PTY
              // untouched if one's already running) — always sent, whether this is a fresh
              // spawn or a reattach.
              upstream?.send(
                JSON.stringify({
                  type: "init",
                  cwd: "/workspace",
                  cols,
                  rows,
                  env: withEgressProxyEnv(undefined),
                })
              );
            };
            upstream.onmessage = (evt) => ws.send(evt.data as string | ArrayBuffer);
            upstream.onclose = () => ws.close();
            upstream.onerror = () => {
              ws.send(JSON.stringify({ type: "error", error: "upstream terminal connection failed" }));
              ws.close(1011, "upstream error");
            };
          } catch (err) {
            ws.send(JSON.stringify({ type: "error", error: err instanceof Error ? err.message : String(err) }));
            ws.close(1011, "terminal setup failed");
          }
        },
        onMessage: (evt) => {
          // Transparent proxy — raw input bytes and resize control frames pass straight through;
          // exec/src/terminal.ts owns the actual protocol.
          if (upstream?.readyState === WebSocket.OPEN) upstream.send(evt.data as string | ArrayBuffer);
        },
        onClose: () => {
          upstream?.close();
          upstream = null;
          // Not "was this explicit" — just schedule the grace release; if
          // POST /terminal/close already ran releaseTerminalPinNow below, the pin entry is
          // already gone and this is a harmless no-op (scheduleTerminalRelease returns early
          // when there's nothing to schedule against).
          scheduleTerminalRelease(sessionId);
        },
      };
    })
  )
  // Explicit "close terminal" (a button, not just navigating away/reloading) — kills the shell
  // now and drops the pin immediately, instead of waiting out a grace window that would otherwise
  // never come from anywhere else. If the session isn't RUNNING, its sandbox has nothing else
  // keeping it up, so tear it down right away too for a snappy "closed = actually gone" result.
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
