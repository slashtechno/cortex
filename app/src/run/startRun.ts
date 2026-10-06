import { getSession, getSessionAllowedTools, setStatus } from "../db/sessions.ts";
import { resolveModel } from "../models/registry.ts";
import { registerRun, unregisterRun, isRunning } from "./abort.ts";
import { runLoop } from "./loop.ts";
import { failRun } from "./failRun.ts";
import type { PermissionCheck, ToolDef } from "./toolDef.ts";

export interface RunDeps {
  tools: ToolDef[];
  checkPermission?: PermissionCheck;
}

// The one entrypoint for chat, scheduled and heartbeat runs; callers differ only in session.trigger.
// Throws if a run is already active. Any failure after the run starts is recorded via failRun, so
// a session never stays RUNNING without an error event.
export async function startRun(sessionId: string, deps: RunDeps): Promise<void> {
  // The check and registration have no await between them, so of two racing callers exactly one wins.
  if (isRunning(sessionId)) {
    throw new Error(`A run is already active for session ${sessionId}`);
  }
  const controller = registerRun(sessionId);
  try {
    await continueRun(sessionId, controller, deps);
  } finally {
    unregisterRun(sessionId);
  }
}

// Runs a session whose controller the caller already registered (and which the caller unregisters).
export async function continueRun(sessionId: string, controller: AbortController, deps: RunDeps): Promise<void> {
  const session = getSession(sessionId);
  if (!session) throw new Error(`Unknown session ${sessionId}`);

  try {
    if (session.status !== "RUNNING") setStatus(sessionId, "RUNNING");
    // Every run and every resume after an approval comes through here, so a limited session never regains tools.
    const allowed = getSessionAllowedTools(sessionId);
    const tools = allowed ? deps.tools.filter((t) => allowed.includes(t.name)) : deps.tools;
    const { model, kind } = await resolveModel(session.provider, session.model, session.reasoningEffort ?? undefined);
    await runLoop(sessionId, {
      model,
      providerKind: kind,
      providerId: session.provider,
      modelId: session.model,
      tools,
      signal: controller.signal,
      checkPermission: deps.checkPermission,
      reasoningEffort: session.reasoningEffort ?? undefined,
      trigger: session.trigger,
    });
  } catch (err) {
    failRun(sessionId, err instanceof Error ? err.message : String(err));
  }
}
