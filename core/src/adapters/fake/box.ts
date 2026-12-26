// An in-memory box for tests: files in a map, commands answered by a handler that tests script, and jobs tests end by hand.
import { posix } from "node:path";
import { numbered, pageLines } from "@cortex/shared";
import { ownerId, type BoxJob, type TrashEntry, type ExecRequest, type ExecResult, type FsRequest, type FsResponse, type JobStart, type Listener, type Owner, type Proc } from "@cortex/shared";
import { BoxError, type Box } from "../../ports/box.ts";

export type FakeExec = (req: ExecRequest, signal: AbortSignal) => Promise<Partial<ExecResult> & { output: string }> | (Partial<ExecResult> & { output: string });

type FakeJob = { id: string; owner: Owner; command: string; startedAt: number; running: boolean; exitCode: number | null; log: string };

export type FakeBox = Box & {
  files: Map<string, string>;
  /** Binary files, such as images; only read, stat and raw see them. */
  blobs: Map<string, Uint8Array<ArrayBuffer>>;
  dirs: Set<string>;
  execs: ExecRequest[];
  /** Every background job start, env included. */
  starts: JobStart[];
  reads: string[];
  boxJobs: Map<string, FakeJob>;
  /** Processes not started as jobs, such as a command's stray child. */
  strays: Proc[];
  killed: string[];
  listening: Listener[] | null;
  trashed: TrashEntry[];
  /** Ends a running job as if its command exited. */
  endJob(id: string, exitCode: number | null, output?: string): void;
  restarts: { id: string; env?: Record<string, string>; cwd?: string; projectId?: string }[];
  restartBox(): void;
};

export function fakeBox(handler: FakeExec = (r) => ({ output: `ran: ${r.command}\n` })): FakeBox {
  const files = new Map<string, string>();
  const blobs = new Map<string, Uint8Array<ArrayBuffer>>();
  const dirs = new Set<string>();
  const execs: ExecRequest[] = [];
  const starts: JobStart[] = [];
  const reads: string[] = [];
  const boxJobs = new Map<string, FakeJob>();
  const trashed: TrashEntry[] = [];
  const restarts: { id: string; env?: Record<string, string>; cwd?: string; projectId?: string }[] = [];
  const at = (cwd: string, p: string) => {
    const full = posix.normalize(posix.join("/", cwd, p)).slice(1);
    if (full.startsWith("..")) throw new BoxError("outside_root", `${p} is outside the workspace`);
    return full.replace(/\/$/, "");
  };
  const need = (p: string) => {
    const v = files.get(p);
    if (v === undefined) throw new BoxError("not_found", `${p} does not exist`);
    return v;
  };
  const under = (p: string) => (k: string) => k === p || k.startsWith(`${p}/`);
  const exists = (p: string) => files.has(p) || dirs.has(p) || [...files.keys(), ...dirs].some((k) => k.startsWith(`${p}/`));
  // Moves a file or folder, with everything below it.
  const relocate = (from: string, to: string) => {
    for (const k of [...files.keys()].filter(under(from))) {
      files.set(to + k.slice(from.length), files.get(k)!);
      files.delete(k);
    }
    for (const d of [...dirs].filter(under(from))) {
      dirs.delete(d);
      dirs.add(to + d.slice(from.length));
    }
  };
  const freeName = (p: string) => {
    let n = 1;
    while (exists(numbered(p, n))) n++;
    return numbered(p, n);
  };
  const ending = (j: FakeJob, exitCode: number | null) => {
    j.running = false;
    j.exitCode = exitCode;
  };

  const fs = async (r: FsRequest): Promise<FsResponse[FsRequest["op"]]> => {
    switch (r.op) {
      case "read": {
        const p = at(r.cwd, r.path);
        reads.push(p);
        const blob = blobs.get(p);
        if (blob) return { path: p, text: "", size: blob.length, mtime: 0, truncated: false, binary: true };
        const text = need(p);
        const max = r.maxBytes ?? 1 << 20;
        return { path: p, text: text.slice(0, max), size: text.length, mtime: 0, truncated: text.length > max, binary: false };
      }
      case "lines": {
        const p = at(r.cwd, r.path);
        reads.push(p);
        const blob = blobs.get(p);
        if (blob) return { path: p, size: blob.length, binary: true, lines: [], total: 0, wrapped: false };
        const bytes = new TextEncoder().encode(need(p));
        return { path: p, size: bytes.length, binary: false, ...(await pageLines(new Blob([bytes]).stream(), r)) };
      }
      case "write": {
        const p = at(r.cwd, r.path);
        const created = !files.has(p);
        files.set(p, r.content);
        return { path: p, size: Buffer.byteLength(r.content), created };
      }
      case "stat": {
        const p = at(r.cwd, r.path);
        const blob = blobs.get(p);
        if (blob) return { path: p, name: posix.basename(p), type: "file", size: blob.length, mtime: 0 };
        if (!files.has(p) && exists(p)) return { path: p, name: posix.basename(p), type: "dir", size: 0, mtime: 0 };
        return { path: p, name: posix.basename(p), type: "file", size: need(p).length, mtime: 0 };
      }
      case "list": {
        const p = at(r.cwd, r.path);
        if (p && !exists(p)) throw new BoxError("not_found", `${p} does not exist`);
        const prefix = p === "" ? "" : `${p}/`;
        const names = new Set([...files.keys(), ...dirs].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split("/")[0]!));
        return { path: p, entries: [...names].map((name) => ({ name, type: files.has(prefix + name) ? "file" : "dir", size: files.get(prefix + name)?.length ?? 0, mtime: 0 })) };
      }
      case "move": {
        const from = at(r.cwd, r.from);
        const to = at(r.cwd, r.to);
        if (exists(to)) throw new BoxError("exists", `${r.to} already exists`);
        if (!exists(from)) throw new BoxError("not_found", `${r.from} does not exist`);
        relocate(from, to);
        return { from, to };
      }
      case "copy": {
        const from = at(r.cwd, r.from);
        const to = at(r.cwd, r.to);
        if (exists(to)) throw new BoxError("exists", `${r.to} already exists`);
        if (!exists(from)) throw new BoxError("not_found", `${r.from} does not exist`);
        for (const [k, v] of [...files.entries()].filter(([k]) => under(from)(k))) files.set(to + k.slice(from.length), v);
        for (const d of [...dirs].filter(under(from))) dirs.add(to + d.slice(from.length));
        return { from, to };
      }
      case "mkdir": {
        const p = at(r.cwd, r.path);
        dirs.add(p);
        return { path: p };
      }
      case "usage": {
        const p = at(r.cwd, r.path);
        const mine = [...files.entries()].filter(([k]) => under(p)(k));
        return { path: p, bytes: mine.reduce((n, [, v]) => n + v.length, 0), files: mine.length };
      }
      case "trash": {
        const p = at(r.cwd, r.path);
        if (!exists(p)) throw new BoxError("not_found", `${p} does not exist`);
        const size = [...files.entries()].filter(([k]) => under(p)(k)).reduce((n, [, v]) => n + v.length, 0);
        const e: TrashEntry = { id: `2026-01-01/${trashed.length}`, path: p, name: posix.basename(p), type: files.has(p) ? "file" : "dir", size, trashedAt: Date.now() };
        relocate(p, `.trash/${e.id}/${e.name}`);
        trashed.push(e);
        return e;
      }
      case "trashList":
        return { entries: [...trashed], bytes: trashed.reduce((n, e) => n + e.size, 0) };
      case "restore": {
        const i = trashed.findIndex((e) => e.id === r.id);
        if (i < 0) throw new BoxError("not_found", "That item is no longer in Trash");
        const e = trashed[i]!;
        const to = freeName(r.to ?? e.path);
        relocate(`.trash/${e.id}/${e.name}`, to);
        trashed.splice(i, 1);
        return { path: to };
      }
      case "emptyTrash": {
        const doomed = trashed.filter((e) => (r.id ? e.id === r.id : r.before !== undefined ? e.trashedAt < r.before : true));
        for (const e of doomed) {
          for (const k of [...files.keys()].filter(under(`.trash/${e.id}`))) files.delete(k);
          trashed.splice(trashed.indexOf(e), 1);
        }
        return { removed: doomed.length };
      }
    }
  };

  const box: FakeBox = {
    root: "/work",
    files,
    blobs,
    dirs,
    execs,
    starts,
    reads,
    boxJobs,
    strays: [],
    killed: [],
    listening: null,
    trashed,
    restarts,
    endJob(id, exitCode, output = "") {
      const j = boxJobs.get(id);
      if (!j) throw new Error(`no fake job ${id}`);
      j.log += output;
      ending(j, exitCode);
    },
    async exec(req, { signal, onOutput }) {
      execs.push(req);
      const work = Promise.resolve(handler(req, signal));
      if (req.promoteAfterMs) {
        const promoted = await Promise.race([work.then(() => false), Bun.sleep(req.promoteAfterMs).then(() => true)]);
        if (promoted && !signal.aborted) {
          const j: FakeJob = { id: req.id, owner: { ...req.owner, jobId: req.id }, command: req.command, startedAt: Date.now(), running: true, exitCode: null, log: "" };
          boxJobs.set(req.id, j);
          void work.then(
            (r) => j.running && ((j.log += r.output), ending(j, r.exitCode ?? 0)),
            () => j.running && ending(j, null),
          );
          return { exitCode: null, timedOut: false, output: "", totalBytes: 0, promoted: true };
        }
      }
      const r = await work;
      if (signal.aborted) throw new Error("Stopped");
      onOutput?.(r.output);
      return { exitCode: 0, timedOut: false, totalBytes: r.output.length, ...r };
    },
    fs: fs as Box["fs"],
    async raw(path) {
      const blob = blobs.get(path);
      return new Response(blob ?? need(path));
    },
    async put(asked, body, onExists) {
      const text = await new Response(body).text();
      const path = onExists === "number" ? freeName(asked) : asked;
      if (dirs.has(path)) throw new BoxError("is_directory", `${path} is a folder`);
      const created = !files.has(path);
      if (!created && onExists === "refuse") throw new BoxError("exists", `${path} already exists`);
      files.set(path, text);
      return { path, size: text.length, created };
    },
    async startJob(req: JobStart) {
      starts.push(req);
      if (boxJobs.has(req.id)) throw new BoxError("exists", `Job ${req.id} already exists`);
      boxJobs.set(req.id, { id: req.id, owner: { ...req.owner, jobId: req.id }, command: req.command, startedAt: Date.now(), running: true, exitCode: null, log: "" });
    },
    async restartJob(id, o) {
      const j = boxJobs.get(id);
      if (!j) throw new BoxError("not_found", `No job ${id}`);
      if (j.running) throw new BoxError("exists", `Job ${id} is still running`);
      restarts.push({ id, ...o });
      j.running = true;
      j.exitCode = null;
      j.startedAt = Date.now();
      j.log += "\n[restarted]\n";
    },
    /** Every process ends without an exit code, as when the box container restarts. */
    restartBox() {
      for (const j of boxJobs.values()) if (j.running) ending(j, null);
      box.strays = [];
    },
    async usage() {
      return { total: 100_000_000_000, used: 40_000_000_000, free: 60_000_000_000 };
    },
    async zip(path) {
      return new Response(JSON.stringify([...files.keys()].filter((f) => f.startsWith(`${path}/`)))).body!;
    },
    async archive() {
      return new Response(JSON.stringify(Object.fromEntries(files))).body!;
    },
    async jobs(): Promise<BoxJob[]> {
      return [...boxJobs.values()].map((j) => ({
        id: j.id,
        owner: j.owner,
        command: j.command,
        pid: 1000,
        startedAt: j.startedAt,
        running: j.running,
        exitCode: j.exitCode,
        logBytes: Buffer.byteLength(j.log),
      }));
    },
    async jobLog(id, from, max) {
      const j = boxJobs.get(id);
      if (!j) throw new BoxError("not_found", `No log for job ${id}`);
      const bytes = Buffer.from(j.log);
      const start = from < 0 ? Math.max(0, bytes.length + from) : Math.min(from, bytes.length);
      const part = bytes.subarray(start, start + max);
      return { text: part.toString(), from: start, next: start + part.length, size: bytes.length };
    },
    async stopJob(id) {
      const j = boxJobs.get(id);
      if (!j?.running) return false;
      ending(j, 143);
      return true;
    },
    async forgetJobs(ids) {
      const gone = ids.filter((id) => !boxJobs.get(id)?.running);
      for (const id of gone) boxJobs.delete(id);
      return gone;
    },
    async procs() {
      return [...[...boxJobs.values()].filter((j) => j.running).map((j) => ({ pid: 1000, pgid: 1000, owner: j.owner })), ...box.strays];
    },
    async kill(taskIds) {
      const doomed = new Set(taskIds);
      for (const j of boxJobs.values()) if (j.running && doomed.has(ownerId(j.owner))) ending(j, 143);
      box.strays = box.strays.filter((p) => !doomed.has(ownerId(p.owner)));
      box.killed.push(...taskIds);
      return [];
    },
    async listeners() {
      return box.listening;
    },
    async health() {
      return { ok: true };
    },
  };
  return box;
}
