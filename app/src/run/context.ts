// Session-scoped context for tool execution (like skills/context.ts), so tools that depend on the
// calling session or its Stop signal need no extra execute() parameter.
import { AsyncLocalStorage } from "node:async_hooks";

interface RunContext {
  sessionId: string;
  signal?: AbortSignal;
}

const storage = new AsyncLocalStorage<RunContext>();

export function runWithSession<T>(sessionId: string, fn: () => T, signal?: AbortSignal): T {
  return storage.run({ sessionId, signal }, fn);
}

export function currentSessionId(): string {
  const ctx = storage.getStore();
  if (!ctx) throw new Error("currentSessionId() called outside a run — this tool must run inside runLoop's execute step");
  return ctx.sessionId;
}

// undefined when the call has no Stop signal.
export function currentAbortSignal(): AbortSignal | undefined {
  return storage.getStore()?.signal;
}
