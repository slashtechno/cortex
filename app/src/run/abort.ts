// Process-local: after a restart there is no live run to abort; recovery.ts reconciles those sessions.
const controllers = new Map<string, AbortController>();

export function registerRun(sessionId: string): AbortController {
  const controller = new AbortController();
  controllers.set(sessionId, controller);
  return controller;
}

export function unregisterRun(sessionId: string): void {
  controllers.delete(sessionId);
}

// The controller's signal reaches both the model call and any running tool, so Stop also kills the
// underlying exec process.
export function requestStop(sessionId: string): boolean {
  const controller = controllers.get(sessionId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function isRunning(sessionId: string): boolean {
  return controllers.has(sessionId);
}
