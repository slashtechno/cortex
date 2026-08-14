// Session-scoped context for tool execution, mirroring skills/context.ts's
// skillContext pattern. Needed by tools whose behavior depends on which
// session is calling (currently only browser_* tools, checking real-browser
// opt-in) without widening ToolDef.execute's signature — every other tool
// stays a pure (args) => result function.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<string>();

export function runWithSession<T>(sessionId: string, fn: () => T): T {
  return storage.run(sessionId, fn);
}

export function currentSessionId(): string {
  const id = storage.getStore();
  if (!id) throw new Error("currentSessionId() called outside a run — this tool must run inside runLoop's execute step");
  return id;
}
