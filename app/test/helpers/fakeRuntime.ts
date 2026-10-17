// An in-memory runtime and box for tests that exercise the app around the agent (scheduler, routes), not the agent.
import { posix } from "node:path";
import type { ChatView, SessionStatus } from "@cortex/shared";
import type { Box, BoxFs, BoxServiceInfo } from "../../src/box/port.ts";
import { BoxError } from "../../src/box/port.ts";
import { ConversationBusy, type AgentRuntime, type SubmitInput } from "../../src/runtime/port.ts";
import { setRuntimeForTest } from "../../src/runtime/index.ts";

export interface FakeRuntime extends AgentRuntime {
  created: { sessionId: string }[];
  submitted: { id: string; input: SubmitInput }[];
  notes: { id: string; text: string }[];
  decided: { id: string; approvalId: string; answer: string }[];
  hidden: { id: string; target: string }[];
  renamed: { id: string; key: string; title: string }[];
  aborted: string[];
  deleted: string[];
  rewound: { id: string; itemId: string }[];
  reclaimed: number;
  // When set, delete() refuses as a run store with unfinished work does.
  busy: boolean;
  statusOf: Map<string, SessionStatus>;
  errorOf: Map<string, string>;
  lastItems: Map<string, ChatView["items"]>;
}

export function makeFakeRuntime(): FakeRuntime {
  const statusOf = new Map<string, SessionStatus>();
  const errorOf = new Map<string, string>();
  const lastItems = new Map<string, ChatView["items"]>();
  let n = 0;
  const seen = new Set<string>();
  const rt: FakeRuntime = {
    created: [],
    submitted: [],
    notes: [],
    decided: [],
    hidden: [],
    renamed: [],
    aborted: [],
    deleted: [],
    rewound: [],
    reclaimed: 0,
    busy: false,
    statusOf,
    errorOf,
    lastItems,
    async start() {},
    async create(o) {
      rt.created.push({ sessionId: o.sessionId });
      const id = `conv-${++n}`;
      statusOf.set(id, "IDLE");
      return id;
    },
    async configure() {},
    async reclaimSpace() {
      rt.reclaimed++;
    },
    async delete(id) {
      if (rt.busy) throw new ConversationBusy();
      rt.deleted.push(id);
    },
    async submit(id, input) {
      if (seen.has(`${id}:${input.requestId}`)) return;
      seen.add(`${id}:${input.requestId}`);
      if (input.whenBusy === "reject" && statusOf.get(id) === "RUNNING") throw new ConversationBusy();
      rt.submitted.push({ id, input });
      if (!statusOf.has(id) || statusOf.get(id) !== "ERROR") statusOf.set(id, "FINISHED");
    },
    async abort(id) {
      rt.aborted.push(id);
    },
    async view(id) {
      const status = statusOf.get(id) ?? "IDLE";
      return {
        sessionId: id,
        status,
        items: lastItems.get(id) ?? [],
        queued: [],
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
        ...(status === "ERROR" ? { error: errorOf.get(id) ?? "failed" } : {}),
      };
    },
    watch(id, on) {
      void rt.view(id).then(on);
      return () => {};
    },
    async footprint() {
      return { system: 100, tools: 200, toolCount: 3 };
    },
    async rewind(id, itemId) {
      if (statusOf.get(id) === "RUNNING") throw new ConversationBusy();
      rt.rewound.push({ id, itemId });
      return id;
    },
    async hideArtifact(id, target) {
      rt.hidden.push({ id, target });
    },
    async renameArtifact(id, key, title) {
      rt.renamed.push({ id, key, title });
    },
    async decide(id, approvalId, answer) {
      rt.decided.push({ id, approvalId, answer });
    },
    async note(id, text) {
      rt.notes.push({ id, text });
    },
    async compact() {
      return true;
    },
    async close() {},
  };
  return rt;
}

// Files in a Map, enough for the folder operations the app performs. `running` is what the box would report for its services.
export function makeMemoryBox(): Box & { files: Map<string, Uint8Array | "dir">; running: Map<string, BoxServiceInfo & { command: string }> } {
  const files = new Map<string, Uint8Array | "dir">();
  const running = new Map<string, BoxServiceInfo & { command: string }>();
  const services: Box["services"] = {
    async start(s) {
      running.set(s.slug, { slug: s.slug, running: true, startedAt: Date.now(), exitCode: null, command: s.command });
    },
    async stop(slug) {
      running.delete(slug);
    },
    async list() {
      return [...running.values()];
    },
    async log() {
      return "";
    },
  };
  const norm = (cwd: string, p: string) => posix.normalize(p.startsWith("/") ? p : `${cwd}/${p}`).replace(/\/$/, "") || "/";
  const dirs = (path: string) => {
    const parts = path.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) files.set(`/${parts.slice(0, i).join("/")}`, files.get(`/${parts.slice(0, i).join("/")}`) ?? "dir");
  };
  const fs = (cwd: string): BoxFs =>
    ({
      cwd,
      async createDir(p: string) {
        dirs(norm(cwd, p));
      },
      async exists(p: string) {
        return files.has(norm(cwd, p));
      },
      async writeFile(p: string, c: string | Uint8Array) {
        const path = norm(cwd, p);
        dirs(path.split("/").slice(0, -1).join("/"));
        files.set(path, typeof c === "string" ? new TextEncoder().encode(c) : c);
      },
      async writeStream(p: string, body: ReadableStream<Uint8Array>) {
        const bytes = new Uint8Array(await new Response(body).arrayBuffer());
        const path = norm(cwd, p);
        dirs(path.split("/").slice(0, -1).join("/"));
        files.set(path, bytes);
        return { size: bytes.length };
      },
      async readStream(p: string) {
        const f = files.get(norm(cwd, p));
        if (!f || f === "dir") throw new BoxError("not_found", "not found");
        return { body: new Response(f as unknown as BodyInit).body!, size: f.length };
      },
      async readBinaryFile(p: string) {
        const f = files.get(norm(cwd, p));
        if (!f || f === "dir") throw new BoxError("not_found", "not found");
        return f;
      },
      async readTextFile(p: string) {
        const f = files.get(norm(cwd, p));
        if (!f || f === "dir") throw new BoxError("not_found", "not found");
        return new TextDecoder().decode(f);
      },
      async renameFile(a: string, b: string) {
        const from = norm(cwd, a),
          to = norm(cwd, b);
        if (!files.has(from)) throw new BoxError("not_found", "not found");
        for (const [k, v] of [...files])
          if (k === from || k.startsWith(`${from}/`)) {
            files.delete(k);
            files.set(to + k.slice(from.length), v);
          }
      },
      async listDir(p: string) {
        const base = norm(cwd, p);
        return [...files]
          .filter(([k]) => k.startsWith(`${base}/`) && !k.slice(base.length + 1).includes("/"))
          .map(([k, v]) => ({
            name: k.split("/").pop()!,
            path: k,
            kind: v === "dir" ? ("directory" as const) : ("file" as const),
            size: v === "dir" ? 0 : v.length,
            mtimeMs: 0,
          }));
      },
      async fileInfo(p: string) {
        const f = files.get(norm(cwd, p));
        if (!f || f === "dir") throw new BoxError("not_found", "not found");
        return { size: f.length };
      },
      async remove(p: string) {
        const base = norm(cwd, p);
        for (const k of [...files.keys()]) if (k === base || k.startsWith(`${base}/`)) files.delete(k);
      },
    }) as unknown as BoxFs;
  return { files, running, services, fs: (cwd) => fs(cwd), exec: async () => ({ exitCode: 0 }) };
}

export function installFakes() {
  const runtime = makeFakeRuntime();
  const box = makeMemoryBox();
  setRuntimeForTest(runtime, box);
  return { runtime, box };
}
