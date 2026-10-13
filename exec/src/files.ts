// File bodies over HTTP streams, for uploads and downloads too large for the JSON /fs calls.
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

type Failure = { code: string; message: string };
const STATUS: Record<string, number> = { not_found: 404, too_large: 413, invalid: 400, permission_denied: 403 };

// An error can answer before the client has sent the whole body; closing keeps that connection from being reused mid-body.
const fail = (f: Failure) => Response.json({ ok: false, error: f }, { status: STATUS[f.code] ?? 500, headers: { Connection: "close" } });

class TooLarge extends Error {}
class Stalled extends Error {}

// A body that stops arriving for this long is dropped, so a connection that died silently cannot hold a temp file open.
let idleMs = 60_000;
export function setUploadIdleMs(ms: number): void {
  idleMs = ms;
}

function failureOf(e: unknown): Failure {
  const code = (e as { code?: string }).code;
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof TooLarge) return { code: "too_large", message: "file is too large" };
  if (e instanceof Stalled) return { code: "timeout", message: "upload stalled" };
  if (code === "ENOENT") return { code: "not_found", message };
  if (code === "EACCES" || code === "EPERM") return { code: "permission_denied", message };
  if (code === "EISDIR") return { code: "is_directory", message };
  if (code === "ENOTDIR") return { code: "not_directory", message };
  return { code: "unknown", message };
}

// Path rules (cwd, `~`, relative) come from the same env the JSON file calls use.
async function resolvePath(url: URL): Promise<string | Failure> {
  const cwd = url.searchParams.get("cwd");
  const path = url.searchParams.get("path");
  if (cwd === null || !path) return { code: "invalid", message: "cwd and path required" };
  const r = await new NodeExecutionEnv({ cwd }).absolutePath(path, BACKGROUND_CONTEXT);
  return r.ok ? (r.value as string) : { code: "invalid", message: r.error.message };
}

// Writes the body to `temp`, stopping past `max` bytes, when no chunk arrives for `idleMs`, or when the caller goes away.
// Bun's Node write streams do not apply backpressure, so a flushed Bun file writer keeps memory flat.
async function receive(body: ReadableStream<Uint8Array>, temp: string, max: number, signal: AbortSignal): Promise<number> {
  const reader = body.getReader();
  const writer = Bun.file(temp).writer();
  let stop: Error | undefined;
  const halt = (e: Error) => {
    stop ??= e;
    reader.cancel().catch(() => {});
  };
  const onAbort = () => halt(new Error("upload aborted"));
  signal.addEventListener("abort", onAbort);
  let size = 0;
  try {
    for (;;) {
      const timer = setTimeout(() => halt(new Stalled()), idleMs);
      const { done, value } = await reader.read().finally(() => clearTimeout(timer));
      if (stop) throw stop;
      if (done) break;
      size += value.length;
      if (size > max) throw new TooLarge();
      writer.write(value);
      await writer.flush();
    }
    await writer.end();
    return size;
  } catch (e) {
    await reader.cancel().catch(() => {});
    await Promise.resolve(writer.end()).catch(() => {});
    throw e;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

// The body goes to a sibling temp file and is renamed into place, so a dropped connection never leaves a partial file.
export async function putFile(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const target = await resolvePath(url);
  if (typeof target !== "string") return fail(target);
  const max = Number(url.searchParams.get("max"));
  if (!Number.isFinite(max) || max <= 0 || !req.body) return fail({ code: "invalid", message: "max and a body required" });
  const temp = join(dirname(target), `.${basename(target)}.${crypto.randomUUID()}.part`);
  try {
    await mkdir(dirname(target), { recursive: true });
    const size = await receive(req.body, temp, max, req.signal);
    await rename(temp, target);
    return Response.json({ ok: true, value: { size } });
  } catch (e) {
    await rm(temp, { force: true });
    return fail(failureOf(e));
  }
}

export async function getFile(req: Request): Promise<Response> {
  const target = await resolvePath(new URL(req.url));
  if (typeof target !== "string") return fail(target);
  try {
    const info = await stat(target);
    if (!info.isFile()) return fail({ code: "is_directory", message: "not a file" });
    return new Response(Bun.file(target), { headers: { "Content-Length": String(info.size) } });
  } catch (e) {
    return fail(failureOf(e));
  }
}
