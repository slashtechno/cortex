import { getSession } from "../db/sessions.ts";
import { getSnapshot, appendEvent } from "../db/events.ts";
import { recordCapabilityApproval } from "../db/approvals.ts";
import { startRun } from "./startRun.ts";
import { runToolAndRecordResult, type ToolDef, type PermissionCheck } from "./loop.ts";
import { loadConfig } from "../config/load.ts";
import { failRun } from "./failRun.ts";
import type { ApprovalRequestedEvent } from "@cortex/shared";

export interface Decision {
  callId: string;
  approved: boolean;
  scope: "once" | "session";
}

// Records the decision on the same durable event log a crash-mid-pause replays
// from, executes the gated call if approved, then re-enters startRun — the same
// entrypoint chat/scheduler/heartbeat use, no separate resume code path.
export async function decideApproval(
  sessionId: string,
  decision: Decision,
  opts: { tools: ToolDef[]; checkPermission?: PermissionCheck }
): Promise<void> {
  const session = getSession(sessionId);
  if (!session) throw new Error(`Unknown session ${sessionId}`);
  if (session.status !== "WAITING_FOR_CONFIRMATION") {
    throw new Error(`Session ${sessionId} is not waiting for confirmation (status: ${session.status})`);
  }

  const request = getSnapshot(sessionId)
    .reverse()
    .find(
      (e): e is typeof e & { payload: ApprovalRequestedEvent } =>
        e.payload.type === "approval.requested" && e.payload.callId === decision.callId
    );
  if (!request) throw new Error(`No pending approval.requested event for call ${decision.callId}`);

  // Guarded from here on: this is invoked fire-and-forget, so anything throwing
  // past this point would otherwise leave the session stuck at
  // WAITING_FOR_CONFIRMATION forever with no error ever reaching the client.
  try {
    appendEvent(sessionId, {
      type: "approval.decided",
      callId: decision.callId,
      approved: decision.approved,
      scope: decision.scope,
    });

    if (decision.approved && decision.scope === "session") {
      recordCapabilityApproval(sessionId, request.payload.capability);
    }

    if (!decision.approved) {
      appendEvent(sessionId, {
        type: "tool.result",
        callId: decision.callId,
        result: { error: "denied by user" },
        isError: true,
      });
    } else {
      const def = opts.tools.find((t) => t.name === request.payload.toolName);
      if (!def) {
        appendEvent(sessionId, {
          type: "tool.result",
          callId: decision.callId,
          result: { error: `Unknown tool: ${request.payload.toolName}` },
          isError: true,
        });
      } else {
        const maxToolRetries = (await loadConfig()).agent?.max_tool_retries ?? 3;
        await runToolAndRecordResult(sessionId, def, request.payload.args, decision.callId, maxToolRetries);
      }
    }

    await startRun(sessionId, opts);
  } catch (err) {
    failRun(sessionId, err instanceof Error ? err.message : String(err));
  }
}
