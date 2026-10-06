import { ZodError } from "zod";
import { appendEvent } from "../db/events.ts";
import { getSession, setStatus } from "../db/sessions.ts";
import { getModelCapabilities } from "../models/discovery.ts";
import { notify } from "../notifications/notify.ts";
import { capToWindow } from "./tokenBudget.ts";
import { runWithSession, currentAbortSignal } from "./context.ts";
import { releaseSandbox } from "./failRun.ts";
import { limitToolResult, DEFAULT_MAX_TOOL_RESULT_CHARS } from "./toolResultLimit.ts";

// Retries of a throwing tool call, with backoff. A validation error is not retried.
export const MAX_TOOL_RETRIES = 3;
import type { PermissionCheck, ToolDef } from "./toolDef.ts";

export interface PendingToolCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

// Retries transient failures only; a ZodError means the arguments are wrong and will fail identically every time.
export async function executeWithRetry(
  def: ToolDef,
  args: unknown,
  maxRetries: number
): Promise<{ output?: unknown; error?: unknown }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return { output: await def.execute(args) };
    } catch (err) {
      lastError = err;
      if (err instanceof ZodError || attempt === maxRetries || currentAbortSignal()?.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  return { error: lastError };
}

// Shared by runLoop's tool calls and decideApproval's post-approval call, so the tool.result shape
// is capped the same way before the event lands (see toolResultLimit.ts).
export async function runToolAndRecordResult(
  sessionId: string,
  def: ToolDef,
  args: unknown,
  callId: string,
  maxToolRetries: number,
  signal?: AbortSignal
): Promise<void> {
  const { output, error } = await runWithSession(sessionId, () => executeWithRetry(def, args, maxToolRetries), signal);
  const session = getSession(sessionId);
  const { contextLength } = session ? await getModelCapabilities(session.provider, session.model) : { contextLength: null };
  const maxChars = capToWindow(DEFAULT_MAX_TOOL_RESULT_CHARS, contextLength, 4);
  if (error === undefined) {
    const result = await limitToolResult(sessionId, callId, output, maxChars);
    appendEvent(sessionId, { type: "tool.result", callId, result, isError: false });
  } else {
    const message = error instanceof Error ? error.message : String(error);
    const result = await limitToolResult(sessionId, callId, { error: message }, maxChars);
    appendEvent(sessionId, { type: "tool.result", callId, result, isError: true });
  }
}

export interface ToolBatchContext {
  toolsByName: Map<string, ToolDef>;
  checkPermission: PermissionCheck;
  maxToolRetries: number;
  signal: AbortSignal;
}

// "stopped": the user aborted mid-batch. "paused": a call needs approval; the run resumes via decideApproval.
export type ToolBatchOutcome = "done" | "stopped" | "paused";

// Runs a turn's tool calls in order. A gated call executes serially: at most one approval is pending
// per session, and calls after it are dropped to be re-requested after the decision.
export async function executeToolCalls(
  sessionId: string,
  calls: PendingToolCall[],
  ctx: ToolBatchContext
): Promise<ToolBatchOutcome> {
  for (const [index, call] of calls.entries()) {
    // A batch has no streamText call between its calls, so a Stop landing mid-batch is only seen here.
    if (ctx.signal.aborted) return "stopped";

    const def = ctx.toolsByName.get(call.toolName);
    if (!def) {
      appendEvent(sessionId, {
        type: "tool.call",
        callId: call.toolCallId,
        toolName: call.toolName,
        args: call.input,
        trust: "sandboxed",
      });
      appendEvent(sessionId, {
        type: "tool.result",
        callId: call.toolCallId,
        result: { error: `Unknown tool: ${call.toolName}` },
        isError: true,
      });
      continue;
    }

    const effectiveTrust = def.dynamicTrust ? await def.dynamicTrust(sessionId) : def.trust;
    appendEvent(sessionId, {
      type: "tool.call",
      callId: call.toolCallId,
      toolName: call.toolName,
      args: call.input,
      trust: effectiveTrust,
    });

    const { allowed, reason } = await ctx.checkPermission(sessionId, {
      toolName: call.toolName,
      description: def.description,
      trust: effectiveTrust,
      alwaysRequiresHuman: def.alwaysRequiresHuman,
      args: call.input,
    });

    if (!allowed) {
      appendEvent(sessionId, {
        type: "approval.requested",
        callId: call.toolCallId,
        toolName: call.toolName,
        args: call.input,
        reason: reason ?? "This action needs your review before it runs.",
        jobId: getSession(sessionId)?.jobId ?? undefined,
        alwaysRequiresHuman: def.alwaysRequiresHuman,
      });

      const dropped = calls.slice(index + 1);
      if (dropped.length) {
        console.warn(
          `Session ${sessionId}: pausing for approval of "${call.toolName}"; ` +
            `${dropped.map((c) => c.toolName).join(", ")} from the same turn will not run ` +
            `and must be re-requested after the decision.`
        );
      }

      setStatus(sessionId, "WAITING_FOR_CONFIRMATION");
      void notify({
        title: "Approval needed",
        message: `${call.toolName} is waiting for your approval in "${getSession(sessionId)?.title ?? "a chat"}".`,
        sessionId,
      });
      // The sandbox is recreated on demand after the decision; the workspace lives on a shared volume.
      releaseSandbox(sessionId, "WAITING_FOR_CONFIRMATION");
      return "paused";
    }

    await runToolAndRecordResult(sessionId, def, call.input, call.toolCallId, ctx.maxToolRetries, ctx.signal);
  }
  return "done";
}
