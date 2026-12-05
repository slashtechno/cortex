// The box daemon's HTTP surface. Every route but /health needs the shared token core generated.
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BoxHealth, ExecResult, FsRequest } from "@cortex/shared";
import { runExec } from "./exec.ts";
import { runFs } from "./fs.ts";
import { listeners } from "./listeners.ts";
import { BoxError, toFailure } from "./errors.ts";

const Owner = z.object({ projectId: z.string().min(1), taskId: z.string().min(1) });
const Exec = z.object({
  id: z.string().min(1),
  command: z.string().min(1),
  cwd: z.string(),
  owner: Owner,
  env: z.record(z.string(), z.string()).optional(),
  timeoutSec: z.number().positive().optional(),
  keepBytes: z.number().int().positive().optional(),
  spillPath: z.string().min(1).optional(),
});
const Fs = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("stat"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("read"), cwd: z.string(), path: z.string(), maxBytes: z.number().int().positive().optional() }),
  z.object({ op: z.literal("write"), cwd: z.string(), path: z.string(), content: z.string() }),
  z.object({ op: z.literal("move"), cwd: z.string(), from: z.string(), to: z.string() }),
  z.object({ op: z.literal("remove"), cwd: z.string(), path: z.string() }),
]);

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** `token` is read per request, so the daemon can serve /health before core has written it. */
export function createBoxApp(o: { root: string; token: () => string | null; version: string }) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, root: o.root, version: o.version } satisfies BoxHealth));

  app.use(async (c, next) => {
    const token = o.token();
    if (!token) return c.json({ error: { code: "permission_denied", message: "The box has no token yet" } }, 503);
    if (!same(c.req.header("authorization") ?? "", `Bearer ${token}`)) return c.json({ error: { code: "permission_denied", message: "Unauthorized" } }, 401);
    await next();
  });

  app.onError((e, c) => {
    const f = toFailure(e);
    return c.json(f.body, f.status as 400);
  });

  const parse = async <T>(schema: z.ZodType<T>, req: Request): Promise<T> => {
    const r = schema.safeParse(await req.json().catch(() => null));
    if (!r.success) throw new BoxError("invalid", r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return r.data;
  };

  app.post("/fs", async (c) => c.json(await runFs(o.root, (await parse(Fs, c.req.raw)) as FsRequest)));

  // Server-sent `out` frames while the command runs, then one `result` or `error`. The caller hanging up kills it.
  app.post("/exec", async (c) => {
    const req = await parse(Exec, c.req.raw);
    const abort = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => abort.abort(), { once: true });
    return streamSSE(c, async (sse) => {
      sse.onAbort(() => abort.abort());
      let writes = Promise.resolve();
      try {
        const result: ExecResult = await runExec(o.root, req, abort.signal, (text) => {
          writes = writes.then(() => sse.writeSSE({ event: "out", data: JSON.stringify({ text }) }));
        });
        await writes;
        await sse.writeSSE({ event: "result", data: JSON.stringify(result) });
      } catch (e) {
        await writes.catch(() => {});
        await sse.writeSSE({ event: "error", data: JSON.stringify(toFailure(e).body) });
      }
    });
  });

  app.get("/listeners", async (c) => c.json(await listeners()));

  return app;
}
