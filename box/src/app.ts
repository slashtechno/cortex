// The box daemon's HTTP surface. Every route but /health needs the shared token core generated.
import { Hono } from "hono";
import rangeParser from "range-parser";
import { streamSSE } from "hono/streaming";
import { timingSafeEqual } from "node:crypto";
import { lstat, statfs } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { z } from "zod";
import { ON_EXISTS, type BoxHealth, type BoxUsage, type ExecResult, type FsRequest } from "@cortex/shared";
import { runExec } from "./exec.ts";
import { runFs, writeStream } from "./fs.ts";
import { listeners } from "./listeners.ts";
import { forgetJobs, killOwners, listJobs, procs, readLog, restartJob, spawnJob, stopProcess } from "./jobs.ts";
import { resolveIn } from "./paths.ts";
import { BoxError, toFailure } from "./errors.ts";

const Owner = z.object({ taskId: z.string().min(1).optional(), jobId: z.string().min(1).optional() });
const Start = z.object({
  id: z.string().min(1),
  command: z.string().min(1),
  cwd: z.string(),
  owner: Owner,
  env: z.record(z.string(), z.string()).optional(),
  timeoutSec: z.number().positive().optional(),
});
const Exec = Start.extend({
  keepBytes: z.number().int().positive(),
  spillPath: z.string().min(1).optional(),
  promoteAfterMs: z.number().int().positive().optional(),
  scan: z.string().optional(),
});
const Fs = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("stat"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("read"), cwd: z.string(), path: z.string(), maxBytes: z.number().int().positive().optional() }),
  z.object({
    op: z.literal("lines"),
    cwd: z.string(),
    path: z.string(),
    offset: z.number().int().positive(),
    limit: z.number().int().positive(),
    maxBytes: z
      .number()
      .int()
      .positive()
      .max(4 * 1024 * 1024),
    wrapBytes: z.number().int().positive(),
  }),
  z.object({ op: z.literal("write"), cwd: z.string(), path: z.string(), content: z.string() }),
  z.object({ op: z.literal("move"), cwd: z.string(), from: z.string(), to: z.string() }),
  z.object({ op: z.literal("copy"), cwd: z.string(), from: z.string(), to: z.string() }),
  z.object({ op: z.literal("mkdir"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("usage"), cwd: z.string(), paths: z.array(z.string()) }),
  z.object({ op: z.literal("trash"), cwd: z.string(), path: z.string() }),
  z.object({ op: z.literal("trashList") }),
  z.object({ op: z.literal("restore"), id: z.string(), to: z.string().optional() }),
  z.object({ op: z.literal("emptyTrash"), id: z.string().optional(), before: z.number().optional() }),
]);
const Zip = z.object({ cwd: z.string(), folders: z.array(z.string().min(1)).min(1) });
const Restart = z.object({ env: z.record(z.string(), z.string()).optional() });
const Ids = z.object({ ids: z.array(z.string()).max(10_000) });
const Exists = z.enum(ON_EXISTS).default("refuse");
const Kill = z.object({ ids: z.array(z.string()).max(10_000) });

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A command's output as the answer, sent as it is made. The status has gone out by then, so a failure is only logged. */
function streamed(command: string[], cwd: string, type: string): Response {
  const p = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  void Promise.all([p.exited, new Response(p.stderr).text()]).then(([code, err]) => {
    if (code !== 0) console.warn(`box: ${command[0]} exited ${code}: ${err.trim().slice(0, 500)}`);
  });
  return new Response(p.stdout, { headers: { "content-type": type } });
}

/** `token` is read per request, so the daemon can serve /health before core has written it. */
export function createBoxApp(o: { root: string; token: () => string | null }) {
  const app = new Hono();
  const root = o.root;

  app.get("/health", (c) => c.json({ ok: true } satisfies BoxHealth));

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

  app.post("/fs", async (c) => c.json(await runFs(root, (await parse(Fs, c.req.raw)) as FsRequest)));

  // A file's bytes, for download and preview.
  app.get("/raw", async (c) => {
    const p = resolveIn(root, ".", c.req.query("path") ?? "");
    const s = await lstat(p);
    if (!s.isFile()) throw new BoxError("is_directory", `${c.req.query("path")} is not a file`);
    const headers = { "accept-ranges": "bytes", "content-type": "application/octet-stream" };
    // One byte range, for seeking in media; anything else, an unsatisfiable range included, gets the whole file, which a server may always send.
    const r = c.req.header("range") ? rangeParser(s.size, c.req.header("range")!, { combine: true }) : -2;
    if (Array.isArray(r) && r.length === 1 && r.type === "bytes") {
      const { start, end } = r[0]!;
      return new Response(Bun.file(p).slice(start, end + 1), { status: 206, headers: { ...headers, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${s.size}` } });
    }
    return new Response(Bun.file(p), { headers: { ...headers, "content-length": String(s.size) } });
  });

  // A file's bytes written from the request body as they arrive; `exists` says what to do when the name is taken.
  app.put("/raw", async (c) => {
    const exists = Exists.safeParse(c.req.query("exists"));
    if (!exists.success) throw new BoxError("invalid", "exists must be refuse, replace or number");
    // An empty file arrives as no body.
    return c.json(await writeStream(root, c.req.query("path") ?? "", c.req.raw.body ?? new Blob([]).stream(), exists.data));
  });

  // Server-sent `out` frames while the command runs, then one `result` or `error`. The caller hanging up before a promotion kills it.
  app.post("/exec", async (c) => {
    const req = await parse(Exec, c.req.raw);
    const abort = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => abort.abort(), { once: true });
    return streamSSE(c, async (sse) => {
      sse.onAbort(() => abort.abort());
      let writes = Promise.resolve();
      try {
        const result: ExecResult = await runExec(root, req, abort.signal, (text) => {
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

  app.post("/jobs", async (c) => {
    const req = await parse(Start, c.req.raw);
    const { meta } = await spawnJob(root, req);
    return c.json({ id: meta.id, pid: meta.pid, startedAt: meta.startedAt });
  });
  app.get("/jobs", async (c) => c.json(await listJobs(root)));
  app.get("/jobs/:id/log", async (c) => c.json(await readLog(root, c.req.param("id"), Number(c.req.query("from") ?? 0), Math.min(Number(c.req.query("max") ?? 65_536), 1 << 20))));
  app.post("/jobs/:id/restart", async (c) => {
    const b = await parse(Restart, c.req.raw);
    const m = await restartJob(root, c.req.param("id"), b.env);
    return c.json({ id: m.id, pid: m.pid, startedAt: m.startedAt });
  });
  app.post("/jobs/:id/stop", (c) => c.json({ stopped: stopProcess(root, c.req.param("id")) }));
  app.post("/jobs/forget", async (c) => c.json({ forgotten: await forgetJobs(root, (await parse(Ids, c.req.raw)).ids) }));

  app.get("/procs", async (c) => c.json(await procs(root)));
  app.post("/kill", async (c) => c.json({ pids: await killOwners(root, (await parse(Kill, c.req.raw)).ids) }));

  app.get("/listeners", async (c) => c.json(await listeners(root)));

  app.get("/usage", async (c) => {
    const s = await statfs(root);
    return c.json({ total: s.blocks * s.bsize, used: (s.blocks - s.bfree) * s.bsize, free: s.bavail * s.bsize } satisfies BoxUsage);
  });

  // The workspace as a gzipped tar, streamed; skills come from core's own copy, so they are left out.
  app.get("/archive", () => streamed(["tar", "-cz", "--exclude", "./skills", "."], root, "application/gzip"));

  // Folders inside one folder as a zip, without the tool output kept in .cortex. Links stay links (-y), so nothing outside them is read.
  // Debian's zip can stream a link; Ubuntu's and Apple's fail on one, so outside the image a folder with links gives a broken zip.
  app.post("/zip", async (c) => {
    const b = await parse(Zip, c.req.raw);
    const cwd = resolveIn(root, ".", b.cwd);
    const found: string[] = [];
    for (const f of b.folders) {
      const s = await lstat(resolveIn(cwd, ".", f)).catch(() => null);
      if (s && !s.isDirectory()) throw new BoxError("not_directory", `${f} is not a folder`);
      if (s) found.push(`./${f}`);
    }
    if (!found.length) throw new BoxError("not_found", `${b.folders[0]} does not exist`);
    return streamed(["zip", "-rqy", "-", ...found, "-x", "*/.cortex/*"], cwd, "application/zip");
  });

  return app;
}
