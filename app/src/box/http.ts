// Box over the daemon's HTTP API (exec/src/index.ts). The token marks `app` as the only legitimate caller.
import { createParser } from "eventsource-parser";
import { BoxError, type Box, type BoxErrorCode, type BoxExecOptions, type BoxFileInfo, type BoxFs, type BoxServiceInfo, type BoxServices } from "./port.ts";

type Wire = { $b64: string };
const isWire = (v: unknown): v is Wire => typeof v === "object" && v !== null && "$b64" in v;
const enc = (v: unknown) => (v instanceof Uint8Array ? { $b64: Buffer.from(v).toString("base64") } : v);
const dec = (v: unknown) => (isWire(v) ? new Uint8Array(Buffer.from(v.$b64, "base64")) : v);

type WireResult = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; path?: string } };

function unwrap(r: WireResult): unknown {
  if (r.ok) return dec(r.value);
  throw new BoxError(r.error.code as BoxErrorCode, r.error.message, r.error.path);
}

interface HttpBoxOptions {
  url: string;
  token: () => string;
}

export class HttpBox implements Box {
  constructor(private readonly o: HttpBoxOptions) {}

  private headers() {
    return { "Content-Type": "application/json", Authorization: `Bearer ${this.o.token()}` };
  }

  private async fsCall<T>(op: string, cwd: string, args: unknown[], signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.o.url}/fs`, { method: "POST", headers: this.headers(), body: JSON.stringify({ op, cwd, args: args.map(enc) }), signal });
    } catch (e) {
      if (signal?.aborted) throw new BoxError("aborted", "aborted");
      throw new BoxError("unavailable", `box unreachable: ${e instanceof Error ? e.message : e}`);
    }
    if (!res.ok) throw new BoxError("unavailable", `box ${op} failed: ${res.status} ${await res.text().catch(() => "")}`);
    return unwrap((await res.json()) as WireResult) as T;
  }

  // Streams a file body to or from `/fs/file`. A failure comes back as the same wire error the JSON calls use.
  private async streamCall(method: "PUT" | "GET", cwd: string, path: string, init: { body?: ReadableStream<Uint8Array>; maxBytes?: number; signal?: AbortSignal }): Promise<Response> {
    const query = new URLSearchParams({ cwd, path, ...(init.maxBytes ? { max: String(init.maxBytes) } : {}) });
    let res: Response;
    try {
      res = await fetch(`${this.o.url}/fs/file?${query}`, {
        method,
        headers: { Authorization: `Bearer ${this.o.token()}` },
        // Forwarding another server's request stream as is gets a 400 from the box; piping it makes it an ordinary stream.
        body: init.body?.pipeThrough(new TransformStream()),
        signal: init.signal,
        ...(init.body ? { duplex: "half" } : {}),
      } as RequestInit);
    } catch (e) {
      if (init.signal?.aborted) throw new BoxError("aborted", "aborted");
      throw new BoxError("unavailable", `box unreachable: ${e instanceof Error ? e.message : e}`);
    }
    if (res.ok) return res;
    const text = await res.text().catch(() => "");
    const wire = (() => {
      try {
        return JSON.parse(text) as WireResult;
      } catch {
        return null;
      }
    })();
    if (wire && !wire.ok) unwrap(wire);
    throw new BoxError("unavailable", `box file ${method} failed: ${res.status} ${text}`);
  }

  private async serviceCall<T>(path: string, init?: { body?: unknown }): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.o.url}${path}`, {
        method: init?.body === undefined ? "GET" : "POST",
        headers: this.headers(),
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new BoxError("unavailable", `box unreachable: ${e instanceof Error ? e.message : e}`);
    }
    if (!res.ok) throw new BoxError("unavailable", `box ${path} failed: ${res.status} ${await res.text().catch(() => "")}`);
    return (await res.json()) as T;
  }

  readonly services: BoxServices = {
    start: async (service) => void (await this.serviceCall("/services/start", { body: service })),
    stop: async (slug) => void (await this.serviceCall("/services/stop", { body: { slug } })),
    list: () => this.serviceCall<BoxServiceInfo[]>("/services"),
    log: async (logPath, lines = 200) => (await this.serviceCall<{ text: string }>(`/services/log?path=${encodeURIComponent(logPath)}&lines=${lines}`)).text,
  };

  fs(cwd: string, signal?: AbortSignal): BoxFs {
    const call = <T>(op: string, ...args: unknown[]) => this.fsCall<T>(op, cwd, args, signal);
    return {
      cwd,
      absolutePath: (p) => call("absolutePath", p),
      joinPath: (parts) => call("joinPath", parts),
      readTextFile: (p) => call("readTextFile", p),
      readTextLines: (p, o) => call("readTextLines", p, o ?? null),
      readBinaryFile: (p) => call("readBinaryFile", p),
      writeFile: (p, c) => call("writeFile", p, c),
      writeStream: async (p, body, o) => ((await (await this.streamCall("PUT", cwd, p, { body, maxBytes: o.maxBytes, signal })).json()) as { value: { size: number } }).value,
      readStream: async (p) => {
        const res = await this.streamCall("GET", cwd, p, { signal });
        return { body: res.body!, size: Number(res.headers.get("Content-Length")) };
      },
      appendFile: (p, c) => call("appendFile", p, c),
      truncateFile: (p, n) => call("truncateFile", p, n),
      flushFile: (p) => call("flushFile", p),
      renameFile: (a, b) => call("renameFile", a, b),
      fileInfo: (p) => call<BoxFileInfo>("fileInfo", p),
      listDir: (p) => call<BoxFileInfo[]>("listDir", p),
      canonicalPath: (p) => call("canonicalPath", p),
      exists: (p) => call("exists", p),
      createDir: (p, o) => call("createDir", p, o ?? null),
      remove: (p, o) => call("remove", p, o ?? null),
      createTempDir: (prefix) => call("createTempDir", prefix ?? null),
      createTempFile: (o) => call("createTempFile", o ?? null),
    };
  }

  // Aborting `signal` drops the connection, and the daemon kills the command's process tree.
  async exec(command: string, o: BoxExecOptions): Promise<{ exitCode: number }> {
    let res: Response;
    try {
      res = await fetch(`${this.o.url}/exec`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ command, cwd: o.cwd, env: o.env, timeout: o.timeoutSec }),
        signal: o.signal,
      });
    } catch (e) {
      if (o.signal?.aborted) throw new BoxError("aborted", "aborted");
      throw new BoxError("unavailable", `box unreachable: ${e instanceof Error ? e.message : e}`);
    }
    if (!res.ok || !res.body) throw new BoxError("unavailable", `box exec failed: ${res.status} ${await res.text().catch(() => "")}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let result: WireResult | undefined;
    const parser = createParser({
      onEvent: ({ event, data }) => {
        if (event === "out") o.onOutput?.((JSON.parse(data) as { text: string }).text);
        else if (event === "result") result = JSON.parse(data) as WireResult;
      },
    });
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        parser.feed(decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      if (o.signal?.aborted) throw new BoxError("aborted", "aborted");
      throw new BoxError("unavailable", `box exec stream failed: ${e instanceof Error ? e.message : e}`);
    }
    if (!result) {
      if (o.signal?.aborted) throw new BoxError("aborted", "aborted");
      throw new BoxError("unavailable", "box exec ended without a result");
    }
    return unwrap(result) as { exitCode: number };
  }
}
