// An in-memory box for tests: files in a map, and commands answered by a handler that tests script.
import { posix } from "node:path";
import type { ExecRequest, ExecResult, FsRequest, FsResponse } from "@cortex/shared";
import { BoxError, type Box } from "../../ports/box.ts";

export type FakeExec = (req: ExecRequest, signal: AbortSignal) => Promise<Partial<ExecResult> & { output: string }> | (Partial<ExecResult> & { output: string });

export function fakeBox(handler: FakeExec = (r) => ({ output: `ran: ${r.command}\n` })): Box & { files: Map<string, string>; execs: ExecRequest[]; reads: string[] } {
  const files = new Map<string, string>();
  const execs: ExecRequest[] = [];
  const reads: string[] = [];
  const at = (cwd: string, p: string) => {
    const full = posix.normalize(posix.join("/", cwd, p)).slice(1);
    if (full.startsWith("..")) throw new BoxError("outside_root", `${p} is outside the workspace`);
    return full;
  };
  const need = (p: string) => {
    const v = files.get(p);
    if (v === undefined) throw new BoxError("not_found", `${p} does not exist`);
    return v;
  };

  const fs = async (r: FsRequest): Promise<FsResponse[FsRequest["op"]]> => {
    switch (r.op) {
      case "read": {
        const p = at(r.cwd, r.path);
        reads.push(p);
        const text = need(p);
        const max = r.maxBytes ?? 1 << 20;
        return { path: p, text: text.slice(0, max), size: text.length, truncated: text.length > max, binary: false };
      }
      case "write": {
        const p = at(r.cwd, r.path);
        const created = !files.has(p);
        files.set(p, r.content);
        return { path: p, size: Buffer.byteLength(r.content), created };
      }
      case "stat": {
        const p = at(r.cwd, r.path);
        return { path: p, name: posix.basename(p), type: "file", size: need(p).length, mtime: 0 };
      }
      case "list": {
        const p = at(r.cwd, r.path);
        const prefix = p === "" ? "" : `${p}/`;
        const names = new Set([...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split("/")[0]!));
        return { path: p, entries: [...names].map((name) => ({ name, type: files.has(prefix + name) ? "file" : "dir", size: files.get(prefix + name)?.length ?? 0, mtime: 0 })) };
      }
      case "move": {
        const from = at(r.cwd, r.from);
        const to = at(r.cwd, r.to);
        if (files.has(to)) throw new BoxError("exists", `${r.to} already exists`);
        files.set(to, need(from));
        files.delete(from);
        return { from, to };
      }
      case "remove": {
        const p = at(r.cwd, r.path);
        const removed = files.delete(p);
        return { path: p, removed };
      }
    }
  };

  return {
    files,
    execs,
    reads,
    async exec(req, { signal, onOutput }) {
      execs.push(req);
      const r = await handler(req, signal);
      if (signal.aborted) throw new Error("Stopped");
      onOutput?.(r.output);
      return { exitCode: 0, timedOut: false, totalBytes: r.output.length, ...r };
    },
    fs: fs as Box["fs"],
    async listeners() {
      return [];
    },
    async health() {
      return { ok: true, root: "/fake", version: "fake" };
    },
  };
}
