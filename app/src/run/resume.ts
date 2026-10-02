import { getSession, setStatus } from "../db/sessions.ts";
import { getSnapshot, appendEvent } from "../db/events.ts";
import { runToolAndRecordResult } from "./toolBatch.ts";
import { continueRun, type RunDeps } from "./startRun.ts";
import { registerRun, unregisterRun, isRunning } from "./abort.ts";
import { loadConfig } from "../config/load.ts";
import { failRun } from "./failRun.ts";
import type { ApprovalRequestedEvent } from "@cortex/shared";

export interface Decision {
  callId: string;
  approved: boolean;
}

// Records the decision on the durable event log, runs the gated call if approved, then continues
// the run through the same path chat/scheduler/heartbeat use.
export async function decideApproval(sessionId: string, decision: Decision, deps: RunDeps): Promise<void> {
  const session = getSession(sessionId);
  if (!session) throw new Error(`Unknown session ${sessionId}`);
  if (session.status !== "WAITING_FOR_CONFIRMATION" || isRunning(sessionId)) {
    throw new Error(`Session ${sessionId} is not waiting for confirmation (status: ${session.status})`);
  }

  const events = getSnapshot(sessionId);
  const request = events.findLast(
    (e): e is typeof e & { payload: ApprovalRequestedEvent } =>
      e.payload.type === "approval.requested" && e.payload.callId === decision.callId
  );
  if (!request) throw new Error(`No pending approval.requested event for call ${decision.callId}`);
  if (events.some((e) => e.payload.type === "approval.decided" && e.payload.callId === decision.callId)) {
    throw new Error(`Approval for call ${decision.callId} was already decided`);
  }

  // Flip to RUNNING and register before any await: a second decision for the same call fails the
  // status check above, and Stop can abort the approved tool while it runs.
  const controller = registerRun(sessionId);
  try {
    setStatus(sessionId, "RUNNING");
    appendEvent(sessionId, { type: "approval.decided", callId: decision.callId, approved: decision.approved });

    if (!decision.approved) {
      appendEvent(sessionId, {
        type: "tool.result",
        callId: decision.callId,
        result: { error: "denied by user" },
        isError: true,
      });
    } else {
      const def = deps.tools.find((t) => t.name === request.payload.toolName);
      if (!def) {
        appendEvent(sessionId, {
          type: "tool.result",
          callId: decision.callId,
          result: { error: `Unknown tool: ${request.payload.toolName}` },
          isError: true,
        });
      } else {
        const maxToolRetries = (await loadConfig()).agent?.max_tool_retries ?? 3;
        await runToolAndRecordResult(
          sessionId,
          def,
          request.payload.args,
          decision.callId,
          maxToolRetries,
          controller.signal
        );
      }
    }

    await continueRun(sessionId, controller, deps);
  } catch (err) {
    failRun(sessionId, err instanceof Error ? err.message : String(err));
  } finally {
    unregisterRun(sessionId);
  }
}
