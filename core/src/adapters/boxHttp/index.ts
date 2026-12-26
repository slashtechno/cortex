// The box daemon over HTTP with the shared token: JSON for files and jobs, server-sent events for a running command.
import { EventSourceParserStream } from "eventsource-parser/stream";
import type { BoxFailure, BoxHealth, BoxJob, JobLog, BoxUsage, ExecResult, Listener, Proc } from "@cortex/shared";
import { BoxError, type Box } from "../../ports/box.ts";

// Health and usage feed status pages: a box that does not answer soon shows as down rather than holding the page.
const HEALTH_MS = 3000;
const USAGE_MS = 5000;

export function boxHttp(o: { url: string; root: string; token: () => string }): Box {
  /** A request with the token; an unreachable box or a failure the box reports becomes a BoxError. */
  async function send(path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${o.url}${path}`, { ...init, headers: { authorization: `Bearer ${o.token()}`, ...init.headers }, signal: signal ?? null });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new BoxError("unreachable", `The box is unreachable at ${o.url}: ${e instanceof Error ? e.message : e}`);
    }
    if (!res.ok) {
      const f = (await res.json().catch(() => null)) as BoxFailure | null;
      throw new BoxError(f?.error.code ?? "unknown", f?.error.message ?? `The box answered ${res.status}`);
    }
    return res;
  }
  const call = (method: string, path: string, body?: unknown, signal?: AbortSignal) =>
    send(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, signal);
  const json = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal) => (await (await call(method, path, body, signal)).json()) as T;

  return {
    root: o.root,
    async exec(req, { signal, onOutput }) {
      const res = await call("POST", "/exec", req, signal);
      const events = res.body!.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
      for await (const e of events) {
        if (e.event === "out") onOutput?.((JSON.parse(e.data) as { text: string }).text);
        else if (e.event === "result") return JSON.parse(e.data) as ExecResult;
        else if (e.event === "error") {
          const f = JSON.parse(e.data) as BoxFailure;
          throw new BoxError(f.error.code, f.error.message);
        }
      }
      if (signal.aborted) throw new Error("Stopped");
      throw new BoxError("unreachable", "The box closed the command's stream before it finished");
    },
    fs: (req, signal) => json("POST", "/fs", req, signal),
    raw: (path, range) => send(`/raw?path=${encodeURIComponent(path)}`, { method: "GET", ...(range ? { headers: { range } } : {}) }),
    zip: async (cwd, folders) => (await call("POST", "/zip", { cwd, folders })).body!,
    put: async (path, body, { overwrite }) =>
      (await (await send(`/raw?path=${encodeURIComponent(path)}${overwrite ? "&overwrite=1" : ""}`, { method: "PUT", body, duplex: "half" } as RequestInit)).json()) as {
        path: string;
        size: number;
        created: boolean;
      },
    startJob: async (req) => void (await call("POST", "/jobs", req)),
    restartJob: async (id, env) => void (await call("POST", `/jobs/${encodeURIComponent(id)}/restart`, { env })),
    jobs: () => json<BoxJob[]>("GET", "/jobs"),
    jobLog: (id, from, max) => json<JobLog>("GET", `/jobs/${encodeURIComponent(id)}/log?from=${from}&max=${max}`),
    stopJob: async (id) => (await json<{ stopped: boolean }>("POST", `/jobs/${encodeURIComponent(id)}/stop`, {})).stopped,
    forgetJobs: async (ids) => (await json<{ forgotten: string[] }>("POST", "/jobs/forget", { ids })).forgotten,
    procs: () => json<Proc[]>("GET", "/procs"),
    kill: async (ids) => (await json<{ pids: number[] }>("POST", "/kill", { ids })).pids,
    listeners: () => json<Listener[] | null>("GET", "/listeners"),
    health: () => json<BoxHealth>("GET", "/health", undefined, AbortSignal.timeout(HEALTH_MS)),
    usage: () => json<BoxUsage>("GET", "/usage", undefined, AbortSignal.timeout(USAGE_MS)),
    archive: async () => (await call("GET", "/archive")).body!,
  };
}
