import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { timingSafeEqual } from "node:crypto";
import { runForeground, runDetached, kill } from "./run.ts";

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

export default app;
