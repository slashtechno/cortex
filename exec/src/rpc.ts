// The box's file-system and shell operations, served by pi-durable's own NodeExecutionEnv so the agent's
// read/write/edit/bash tools behave here exactly as they do locally. `app` calls these over HTTP.
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

type Wire = { $b64: string };
const isWire = (v: unknown): v is Wire => typeof v === "object" && v !== null && "$b64" in v;

export const encode = (v: unknown): unknown => (v instanceof Uint8Array ? { $b64: Buffer.from(v).toString("base64") } : v);
export const decode = (v: unknown): unknown => (isWire(v) ? new Uint8Array(Buffer.from(v.$b64, "base64")) : v);

const FS_OPS = new Set([
  "absolutePath", "joinPath", "readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile",
  "truncateFile", "flushFile", "renameFile", "fileInfo", "listDir", "canonicalPath", "exists", "createDir",
  "remove", "createTempDir", "createTempFile",
]);

type AnyResult = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; path?: string } };

function wireResult(r: AnyResult) {
  if (r.ok) return { ok: true, value: encode(r.value) };
  return { ok: false, error: { code: r.error.code, message: r.error.message, path: r.error.path } };
}

export async function runFsOp(op: string, cwd: string, args: unknown[], signal: AbortSignal) {
  if (!FS_OPS.has(op)) return { ok: false, error: { code: "invalid", message: `unknown file operation ${op}` } };
  const env = new NodeExecutionEnv({ cwd });
  const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
  // Every FileSystem method takes its arguments positionally, then the context.
  const result = await (env as unknown as Record<string, (...a: unknown[]) => Promise<AnyResult>>)[op]!(...args.map(decode), context);
  return wireResult(result);
}

export interface ExecRequest {
  command: string;
  cwd: string;
  env?: Record<string, string>;
  timeout?: number;
}

// Streams combined output through `onOutput`; the caller's disconnect aborts `signal`, which kills the process tree.
export async function runShell(req: ExecRequest, signal: AbortSignal, onOutput: (text: string, stream: string) => void) {
  const env = new NodeExecutionEnv({ cwd: req.cwd });
  const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
  const result = await env.exec(
    req.command,
    {
      cwd: req.cwd,
      env: req.env,
      timeout: req.timeout,
      onOutput: (text: string, _ctx: unknown, info?: { stream?: string }) => onOutput(text, info?.stream ?? "stdout"),
    },
    context
  );
  return wireResult(result as AnyResult);
}
