// The box daemon over HTTP with the shared token: JSON for files and jobs, server-sent events for a running command.
import { EventSourceParserStream } from "eventsource-parser/stream";
import type { BoxFailure, BoxHealth, BoxJob, BoxJobLog, BoxUsage, ExecResult, Listener, Proc } from "@cortex/shared";
import { BoxError, type Box } from "../../ports/box.ts";

// Health and usage feed status pages: a box that does not answer soon shows as down rather than holding the page.
const HEALTH_MS = 3000;
const USAGE_MS = 5000;

export function boxHttp(o: { url: string; token: () => string }): Box {
  const headers = () => ({ authorization: `Bearer ${o.token()}`, "content-type": "application/json" });

  async function call(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${o.url}${path}`, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body), signal });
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
  const json = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal) => (await (await call(method, path, body, signal)).json()) as T;

  return {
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
    raw: (path) => call("GET", `/raw?path=${encodeURIComponent(path)}`),
    async put(path, body, { overwrite }) {
      let res: Response;
      try {
        res = await fetch(`${o.url}/raw?path=${encodeURIComponent(path)}${overwrite ? "&overwrite=1" : ""}`, {
          method: "PUT",
          headers: { authorization: `Bearer ${o.token()}` },
          body,
          duplex: "half",
        } as RequestInit);
      } catch (e) {
        throw new BoxError("unreachable", `The box is unreachable at ${o.url}: ${e instanceof Error ? e.message : e}`);
      }
      if (!res.ok) {
        const f = (await res.json().catch(() => null)) as BoxFailure | null;
        throw new BoxError(f?.error.code ?? "unknown", f?.error.message ?? `The box answered ${res.status}`);
      }
      return (await res.json()) as { path: string; size: number; created: boolean };
    },
    startJob: async (req) => void (await call("POST", "/jobs", req)),
    restartJob: async (id, env) => void (await call("POST", `/jobs/${encodeURIComponent(id)}/restart`, env ? { env } : {})),
    jobs: () => json<BoxJob[]>("GET", "/jobs"),
    jobLog: (id, from, max) => json<BoxJobLog>("GET", `/jobs/${encodeURIComponent(id)}/log?from=${from}&max=${max}`),
    stopJob: async (id) => (await json<{ stopped: boolean }>("POST", `/jobs/${encodeURIComponent(id)}/stop`, {})).stopped,
    forgetJobs: async (ids) => (await json<{ forgotten: string[] }>("POST", "/jobs/forget", { ids })).forgotten,
    procs: () => json<Proc[]>("GET", "/procs"),
    kill: async (tasks) => (await json<{ pids: number[] }>("POST", "/kill", { tasks })).pids,
    listeners: () => json<Listener[]>("GET", "/listeners"),
    health: () => json<BoxHealth>("GET", "/health", undefined, AbortSignal.timeout(HEALTH_MS)),
    usage: () => json<BoxUsage>("GET", "/usage", undefined, AbortSignal.timeout(USAGE_MS)),
    archive: async () => (await call("GET", "/archive")).body!,
  };
}
