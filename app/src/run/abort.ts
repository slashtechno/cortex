// Process-local only, deliberately NOT persisted — abort only means something
// to the process holding the live run (same reasoning as the old Python
// system's runstate.py in-memory _stop_events). If the process restarts,
// there's no live run to abort anyway; recovery.ts handles that case instead.
const controllers = new Map<string, AbortController>();

export function registerRun(sessionId: string): AbortController {
  const controller = new AbortController();
  controllers.set(sessionId, controller);
  return controller;
}

export function unregisterRun(sessionId: string): void {
  controllers.delete(sessionId);
}

// Threaded into both the streamText call's abortSignal AND any exec RPC
// call's signal — aborting mid-tool-call kills the underlying exec process
// too (exec's kill-on-disconnect), not just the model call.
export function requestStop(sessionId: string): boolean {
  const controller = controllers.get(sessionId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function isRunning(sessionId: string): boolean {
  return controllers.has(sessionId);
}
