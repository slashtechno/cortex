// Session-scoped context for tool execution, mirroring skills/context.ts's
// skillContext pattern. Needed by tools whose behavior depends on which
// session is calling (browser_* tools checking real-browser opt-in; workspace_exec
// combining this with its own timeout so Stop can cancel an in-flight command)
// without widening ToolDef.execute's signature — every other tool stays a pure
// (args) => result function.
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

// undefined when the current tool call has no run to be stopped by — e.g. the
// approved-call path in resume.ts, which runs before startRun re-registers one.
export function currentAbortSignal(): AbortSignal | undefined {
  return storage.getStore()?.signal;
}
