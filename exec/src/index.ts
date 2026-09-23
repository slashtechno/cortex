import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { timingSafeEqual } from "node:crypto";
import { runForeground, runDetached, kill } from "./run.ts";
import { getOrCreateTerminal, attach, detach, closeTerminal, resize, write, hasTerminal } from "./terminal.ts";

// Narrow RPC surface: submit a command, get output back (streamed). This is
// the ONLY thing app talks to in this container. Root, unrestricted network,
// no secrets baked into this process's own env — see claude-plans/wise-napping-island.md
// for why that trade is accepted. EXEC_TOKEN below is not a data secret: stealing it
// doesn't expose any data, it just lets its holder call an RPC that's already
// unauthenticated by design intent — it exists to stop anything OTHER than `app` on the
// same docker network (or this port getting published by mistake) from directing
// arbitrary command execution here.
//
// /run and /spawn's optional `env` IS a real secret pathway (app/src/vault/execEnv.ts) —
// forwarded per-call, never written here, so a shell command that runs `env`/`printenv`
// is the actual exposure, not this file. See execEnv.ts and vault.tsx for the trade.
const EXEC_TOKEN = process.env.EXEC_TOKEN;
if (!EXEC_TOKEN) {
  throw new Error(
    "EXEC_TOKEN not set — refusing to start unauthenticated. This service accepts arbitrary shell " +
      "commands; every caller must present it as `Authorization: Bearer <EXEC_TOKEN>`."
  );
}

const EXEC_TOKEN_BUF = Buffer.from(`Bearer ${EXEC_TOKEN}`);

function isAuthorized(header: string | undefined): boolean {
  if (!header) return false;
  const buf = Buffer.from(header);
  // timingSafeEqual throws on length mismatch rather than returning false —
  // most requests (wrong/missing token) won't be the exact expected length.
  return buf.length === EXEC_TOKEN_BUF.length && timingSafeEqual(buf, EXEC_TOKEN_BUF);
}

const app = new Hono();

app.use("/*", async (c, next) => {
  if (!isAuthorized(c.req.header("Authorization"))) return c.json({ error: "unauthorized" }, 401);
  await next();
});

app.post("/run", async (c) => {
  const { command, cwd, env } = await c.req.json<{ command: string[]; cwd?: string; env?: Record<string, string> }>();
  if (!Array.isArray(command) || command.length === 0) {
    return c.json({ error: "command must be a non-empty array" }, 400);
  }

  const controller = new AbortController();
  // Kill-on-disconnect: if the app-side caller aborts the RPC call (Stop
  // button, or app's own AbortController firing), this connection closing
  // is what tears down the underlying process here.
  c.req.raw.signal.addEventListener("abort", () => controller.abort());

  return streamSSE(c, async (stream) => {
    try {
      for await (const chunk of runForeground({ command, cwd, env }, controller.signal)) {
        await stream.writeSSE({
          event: "exitCode" in chunk ? "exit" : chunk.stream,
          data: JSON.stringify(chunk),
        });
      }
    } catch (err) {
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ message: err instanceof Error ? err.message : String(err) }),
      });
    }
  });
});

// Outlive-the-turn primitive: returns immediately, process keeps running.
app.post("/spawn", async (c) => {
  const { command, cwd, env } = await c.req.json<{ command: string[]; cwd?: string; env?: Record<string, string> }>();
  if (!Array.isArray(command) || command.length === 0) {
    return c.json({ error: "command must be a non-empty array" }, 400);
  }
  const handle = runDetached({ command, cwd, env });
  return c.json(handle);
});

app.post("/kill/:id", (c) => {
  const ok = kill(c.req.param("id"));
  return c.json({ killed: ok });
});

// Explicit "close terminal" — see terminal.ts's closeTerminal for the distinction from a
// dropped connection, which keeps the PTY alive for a grace window instead.
app.post("/terminal/close", (c) => {
  closeTerminal(c.req.query("session") ?? "");
  return c.json({ closed: true });
});

// PTY bridge for app/src/routes/terminalWs.ts's human-facing terminal. Messages: a text (JSON)
// frame is a control message (`init` on first connect, `resize` any time); a binary frame is raw
// PTY input, relayed straight to Bun.Terminal.write(). Output flows back as binary frames only.
app.get(
  "/terminal/ws",
  upgradeWebSocket((c) => {
    const sessionId = c.req.query("session") ?? "";
    // app's terminalWs.ts sends `init` on EVERY connection, not just a first spawn (it's
    // idempotent for getOrCreateTerminal, so it doesn't need to know whether this is a fresh
    // spawn or a reattach) — so onOpen's own attach below and the init handler's would otherwise
    // both fire for the same connection, sending the replay buffer twice. This flag makes attach
    // happen exactly once per connection regardless of which path gets there first.
    let attached = false;
    return {
      onOpen: (_evt, ws: WSContext) => {
        // Attaches immediately if a PTY already exists, without waiting for `init` — covers a
        // bare reattach that never sends one at all (e.g. a raw client testing the wire protocol
        // directly).
        if (hasTerminal(sessionId)) {
          attach(sessionId, ws);
          attached = true;
        }
      },
      onMessage: (evt, ws: WSContext) => {
        if (typeof evt.data === "string") {
          let msg: { type?: string; cwd?: string; cols?: number; rows?: number; env?: Record<string, string> };
          try {
            msg = JSON.parse(evt.data);
          } catch {
            return;
          }
          if (msg.type === "init") {
            getOrCreateTerminal(sessionId, {
              cwd: msg.cwd ?? "/workspace",
              cols: msg.cols ?? 80,
              rows: msg.rows ?? 24,
              env: msg.env,
            });
            if (!attached) {
              attach(sessionId, ws);
              attached = true;
            }
          } else if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number") {
            resize(sessionId, msg.cols, msg.rows);
          }
          return;
        }
        write(sessionId, evt.data instanceof ArrayBuffer ? new Uint8Array(evt.data) : new Uint8Array());
      },
      onClose: (_evt, ws: WSContext) => detach(sessionId, ws),
    };
  })
);

export default app;
