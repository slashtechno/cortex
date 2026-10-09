import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import { timingSafeEqual } from "node:crypto";
import { runForeground, runDetached, kill } from "./run.ts";
import { runFsOp, runShell, type ExecRequest } from "./rpc.ts";
import { getOrCreateTerminal, attach, detach, closeTerminal, resize, write, hasTerminal } from "./terminal.ts";

// The only service `app` talks to in this container: submit a command, get output back (streamed).
// EXEC_TOKEN keeps anything other than `app` on the docker network from running commands here; it
// guards no data. /run and /spawn's `env` is forwarded per call and never stored in this process.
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
  // timingSafeEqual throws on a length mismatch, so compare lengths first.
  return buf.length === EXEC_TOKEN_BUF.length && timingSafeEqual(buf, EXEC_TOKEN_BUF);
}

const app = new Hono();

app.use("/*", async (c, next) => {
  if (!isAuthorized(c.req.header("Authorization"))) return c.json({ error: "unauthorized" }, 401);
  await next();
});

interface RunBody {
  command: string[];
  cwd?: string;
  env?: Record<string, string>;
}

// Returns the validated body, or a 400 response for bad JSON or a malformed `command`.
async function parseRunBody(c: Context): Promise<RunBody | Response> {
  let body: Partial<RunBody> | null;
  try {
    body = await c.req.json<Partial<RunBody>>();
  } catch {
    return c.json({ error: "body must be valid JSON" }, 400);
  }
  const command = body?.command;
  if (!Array.isArray(command) || command.length === 0 || !command.every((a) => typeof a === "string")) {
    return c.json({ error: "command must be a non-empty array of strings" }, 400);
  }
  return { command, cwd: body?.cwd, env: body?.env };
}

// File operations for pi-durable's ExecutionEnv and the Files panel. Body: { op, cwd, args }.
app.post("/fs", async (c) => {
  const body = await c.req.json<{ op?: string; cwd?: string; args?: unknown[] }>().catch(() => null);
  if (!body?.op || typeof body.cwd !== "string" || !Array.isArray(body.args)) return c.json({ error: "op, cwd and args required" }, 400);
  const controller = new AbortController();
  c.req.raw.signal.addEventListener("abort", () => controller.abort());
  return c.json(await runFsOp(body.op, body.cwd, body.args, controller.signal));
});

// One shell command, streamed as SSE: `out` events while it runs, then one `result`. The caller disconnecting kills it.
app.post("/exec", async (c) => {
  const body = await c.req.json<Partial<ExecRequest>>().catch(() => null);
  if (!body || typeof body.command !== "string" || typeof body.cwd !== "string") return c.json({ error: "command and cwd required" }, 400);
  const controller = new AbortController();
  c.req.raw.signal.addEventListener("abort", () => controller.abort());
  return streamSSE(c, async (stream) => {
    const pending: Promise<void>[] = [];
    const result = await runShell(body as ExecRequest, controller.signal, (text, from) => {
      pending.push(stream.writeSSE({ event: "out", data: JSON.stringify({ text, stream: from }) }));
    });
    await Promise.all(pending);
    await stream.writeSSE({ event: "result", data: JSON.stringify(result) });
  });
});

app.post("/run", async (c) => {
  const body = await parseRunBody(c);
  if (body instanceof Response) return body;

  // The caller's connection closing (Stop, or app's own abort) kills the process.
  const controller = new AbortController();
  c.req.raw.signal.addEventListener("abort", () => controller.abort());

  return streamSSE(c, async (stream) => {
    try {
      for await (const chunk of runForeground(body, controller.signal)) {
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

// Returns immediately; the process outlives the request.
app.post("/spawn", async (c) => {
  const body = await parseRunBody(c);
  if (body instanceof Response) return body;
  return c.json(runDetached(body));
});

app.post("/kill/:id", (c) => {
  const ok = kill(c.req.param("id"));
  return c.json({ killed: ok });
});

// Explicit close kills the PTY now; a dropped connection keeps it for a grace window (see terminal.ts).
app.post("/terminal/close", (c) => {
  closeTerminal(c.req.query("session") ?? "");
  return c.json({ closed: true });
});

// PTY bridge for app's terminal route. A text (JSON) frame is a control message (`init`, `resize`);
// a binary frame is raw PTY input. Output flows back as binary frames.
app.get(
  "/terminal/ws",
  upgradeWebSocket((c) => {
    const sessionId = c.req.query("session") ?? "";
    // app sends `init` on every connection, so onOpen's attach and the init handler's would both send the replay buffer; this makes attach happen once per connection.
    let attached = false;
    return {
      onOpen: (_evt, ws: WSContext) => {
        // Attach right away to an existing PTY; a raw reattach may never send `init`.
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
