import { getSession, setStatus } from "../db/sessions.ts";
import { resolveModel } from "../models/registry.ts";
import { registerRun, unregisterRun } from "./abort.ts";
import { runLoop, type ToolDef, type PermissionCheck } from "./loop.ts";

// THE single entrypoint used by chat, the scheduler, and the heartbeat alike
// — no separate run-type code paths (named DRY requirement from the plan).
// Callers only differ in how they got here (session.trigger), never in what
// happens once a session exists.
export async function startRun(
  sessionId: string,
  opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }
): Promise<void> {
  const session = getSession(sessionId);
  if (!session) throw new Error(`Unknown session ${sessionId}`);

  if (session.status !== "RUNNING") setStatus(sessionId, "RUNNING");

  const model = await resolveModel(session.provider, session.model);
  const controller = registerRun(sessionId);

  try {
    await runLoop(sessionId, {
      model,
      providerId: session.provider,
      modelId: session.model,
      tools: opts.tools,
      signal: controller.signal,
      checkPermission: opts.checkPermission,
      reasoningEffort: session.reasoningEffort ?? undefined,
    });
  } finally {
    unregisterRun(sessionId);
  }
}
