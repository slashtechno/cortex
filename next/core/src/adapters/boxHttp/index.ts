// The box daemon over HTTP with the shared token: JSON for files, server-sent events for a running command.
import { EventSourceParserStream } from "eventsource-parser/stream";
import type { BoxFailure, BoxHealth, ExecResult, Listener } from "@cortex/shared";
import { BoxError, type Box } from "../../ports/box.ts";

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

    async fs(req, signal) {
      return (await (await call("POST", "/fs", req, signal)).json()) as never;
    },

    async listeners() {
      return (await (await call("GET", "/listeners")).json()) as Listener[];
    },

    async health() {
      return (await (await call("GET", "/health", undefined, AbortSignal.timeout(3000))).json()) as BoxHealth;
    },
  };
}
