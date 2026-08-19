import { getSession, setStatus } from "../db/sessions.ts";
import { resolveModel } from "../models/registry.ts";
import { registerRun, unregisterRun, isRunning } from "./abort.ts";
import { runLoop, type ToolDef, type PermissionCheck } from "./loop.ts";

// THE single entrypoint used by chat, the scheduler, and the heartbeat alike
// — no separate run-type code paths (named DRY requirement from the plan).
// Callers only differ in how they got here (session.trigger), never in what
// happens once a session exists.
export async function startRun(
  sessionId: string,
  opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }
): Promise<void> {
  // Two callers racing in (e.g. a fast double-click on retry, or a scheduled trigger landing
  // mid-run) previously could both read session.status before either set it to RUNNING, and
  // both proceed into runLoop concurrently — two replies to the same message, interleaved in
  // the same event log. isRunning/registerRun is process-local and synchronous, so checking and
  // registering back-to-back with no `await` between them closes that window: whichever call
  // reaches this line first wins, the other throws immediately instead of racing into runLoop.
  if (isRunning(sessionId)) {
    throw new Error(`A run is already active for session ${sessionId}`);
  }
  const controller = registerRun(sessionId);

  try {
    const session = getSession(sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);

    if (session.status !== "RUNNING") setStatus(sessionId, "RUNNING");

    const { model, kind } = await resolveModel(session.provider, session.model, session.reasoningEffort ?? undefined);

    await runLoop(sessionId, {
      model,
      providerKind: kind,
      providerId: session.provider,
      modelId: session.model,
      tools: opts.tools,
      signal: controller.signal,
      checkPermission: opts.checkPermission,
      reasoningEffort: session.reasoningEffort ?? undefined,
      trigger: session.trigger,
    });
  } finally {
    unregisterRun(sessionId);
  }
}
