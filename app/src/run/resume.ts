import { getSession } from "../db/sessions.ts";
import { getSnapshot, appendEvent } from "../db/events.ts";
import { recordCapabilityApproval } from "../db/approvals.ts";
import { startRun } from "./startRun.ts";
import { runWithSession } from "./context.ts";
import { executeWithRetry, type ToolDef, type PermissionCheck } from "./loop.ts";
import { loadConfig } from "../config/load.ts";
import { failRun } from "./failRun.ts";
import type { ApprovalRequestedEvent } from "@cortex/shared";

export interface Decision {
  callId: string;
  approved: boolean;
  scope: "once" | "session";
}

// The human's approve/deny decision, appended as an event on the same log a
// crash-mid-pause would replay from — not a side file. Executes the
// originally-gated call (if approved), records session-scope approvals so
// the rest of the session's calls in that bucket auto-allow, then re-enters
// startRun — the SAME entrypoint chat/scheduler/heartbeat use, no special
// "resume" code path duplicating the run loop.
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

  // Guarded from here on: decideApproval is only ever invoked fire-and-
  // forget (chat.ts's POST /approvals route does `.catch(err =>
  // console.error(...))`, same as startRun), so anything that throws past
  // this point would otherwise leave the session stuck at
  // WAITING_FOR_CONFIRMATION forever — server-side log only, no error event,
  // no status change ever reaching the client via SSE. The two throws above
  // are request-validation errors (unknown session, no pending approval),
  // not writes, so they're left alone — nothing needs recording for a
  // request that never got this far.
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
        const { output, error } = await runWithSession(sessionId, () =>
          executeWithRetry(def, request.payload.args, maxToolRetries)
        );
        if (error === undefined) {
          appendEvent(sessionId, { type: "tool.result", callId: decision.callId, result: output, isError: false });
        } else {
          appendEvent(sessionId, {
            type: "tool.result",
            callId: decision.callId,
            result: { error: error instanceof Error ? error.message : String(error) },
            isError: true,
          });
        }
      }
    }

    await startRun(sessionId, opts);
  } catch (err) {
    failRun(sessionId, err instanceof Error ? err.message : String(err));
  }
}
