import { streamText, tool as aiTool, type LanguageModel, type ToolSet, type Schema } from "ai";
import { ZodError, type z } from "zod";
import { appendEvent } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";
import { buildMessages } from "./messages.ts";
import { pickUpSteering } from "./steering.ts";
import { runWithSession } from "./context.ts";
import { loadConfig } from "../config/load.ts";
import { failRun } from "./failRun.ts";

export interface ToolDef {
  name: string;
  description: string;
  // Either a zod schema (built-in/skill tools) or an AI SDK jsonSchema()
  // wrapper (MCP-sourced tools, whose servers declare raw JSON Schema, not
  // zod — see mcp/toolAdapter.ts). Both satisfy AI SDK's tool() signature.
  inputSchema: z.ZodTypeAny | Schema<unknown>;
  capability: string | null;
  execute: (args: unknown) => Promise<unknown>;
}

// Permission check seam — Phase 5 replaces this with the real classifier +
// capability-bucket pipeline. Default here (always allow) exists ONLY so
// Phase 4's loop mechanics can be built and tested independently; nothing in
// Phase 4 depends on this staying permissive.
export type PermissionCheck = (
  sessionId: string,
  toolCall: { toolName: string; capability: string | null; args: unknown }
) => Promise<{ allowed: boolean }>;

const defaultPermissionCheck: PermissionCheck = async () => ({ allowed: true });

// [agent].max_tool_retries — covers transient failures (a flaky MCP server,
// a momentary exec hiccup), not tool calls that fail because the request
// itself is wrong: a ZodError means the model's own args didn't match the
// schema, which will fail identically on every retry, so those are never
// retried regardless of the configured count.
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
      if (err instanceof ZodError || attempt === maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  return { error: lastError };
}

function toAiSdkTools(tools: ToolDef[]): ToolSet {
  const out: ToolSet = {};
  for (const t of tools) {
    // Deliberately no `execute` here — tool calls are intercepted and run
    // manually below so permission gating can pause BEFORE execution. AI
    // SDK only used for "one model call + tool defs" per the plan; the loop
    // itself, not AI SDK's own multi-step machinery, drives continuation.
    out[t.name] = aiTool({ description: t.description, inputSchema: t.inputSchema });
  }
  return out;
}

export interface RunLoopOptions {
  model: LanguageModel;
  providerId: string;
  modelId: string;
  tools: ToolDef[];
  signal: AbortSignal;
  checkPermission?: PermissionCheck;
}

export async function runLoop(sessionId: string, opts: RunLoopOptions): Promise<void> {
  const checkPermission = opts.checkPermission ?? defaultPermissionCheck;
  const toolsByName = new Map(opts.tools.map((t) => [t.name, t]));
  const aiSdkTools = toAiSdkTools(opts.tools);
  const maxToolRetries = (await loadConfig()).agent?.max_tool_retries ?? 3;

  let steeringWatermark = 0;

  // One guard around the whole loop, not one per call site: every
  // appendEvent/setStatus below this point is a DB write that can fail the
  // same way the error-recording writes can (see failRun's comment) — a
  // per-site try/catch would need to be repeated at every one of them and
  // reliably miss the next one added later. Whatever throws — buildMessages,
  // the model stream, a tool call, or any of the appendEvent/setStatus calls
  // themselves — funnels through the same failRun() path.
  try {
    while (true) {
      if (opts.signal.aborted) {
        failRun(sessionId, "User stopped");
        return;
      }

      const messages = await buildMessages(sessionId, opts.providerId, opts.modelId, opts.tools);
      const result = streamText({
        model: opts.model,
        messages,
        tools: aiSdkTools,
        abortSignal: opts.signal,
      });

      let text = "";
      const toolCalls: { toolCallId: string; toolName: string; input: unknown }[] = [];

      for await (const chunk of result.fullStream) {
        if (chunk.type === "text-delta") {
          text += chunk.text;
          appendEvent(sessionId, { type: "assistant.delta", text: chunk.text });
        } else if (chunk.type === "tool-call") {
          toolCalls.push({ toolCallId: chunk.toolCallId, toolName: chunk.toolName, input: chunk.input });
        } else if (chunk.type === "error") {
          throw chunk.error;
        }
      }

      // AI SDK's fullStream can end silently on abort (no thrown error)
      // rather than surfacing an AbortError, so the abort must be checked
      // here too — otherwise an early-enough abort reads as "legitimately
      // empty response" and the run finishes clean instead of reporting the
      // stop. Not something the catch below can see, since nothing threw.
      if (opts.signal.aborted) {
        failRun(sessionId, "User stopped");
        return;
      }

      if (text) {
        appendEvent(sessionId, { type: "assistant.message", text });
      }

      if (toolCalls.length === 0) {
        setStatus(sessionId, "FINISHED");
        return;
      }

      // Gated tool calls execute serially — at most one WAITING_FOR_CONFIRMATION
      // outstanding per session, sidestepping the parallel-approval replay
      // hazard by construction (see the plan's Phase 5 notes). Ungated calls
      // in the same batch run immediately, in order, no extra round trip —
      // the common case (e.g. editing several files in one turn) stays fully
      // parallel. Only the tail AFTER a gated call is left unprocessed: it
      // hasn't been decided on yet, so logging it now would either execute
      // something ungated-and-later or fabricate a second pending approval
      // (the "at most one" invariant above). That tail is dropped with a
      // logged warning — not lost silently — and the model gets asked again
      // next turn for anything it still needs.
      for (const call of toolCalls) {
        const def = toolsByName.get(call.toolName);
        if (!def) {
          appendEvent(sessionId, {
            type: "tool.result",
            callId: call.toolCallId,
            result: { error: `Unknown tool: ${call.toolName}` },
            isError: true,
          });
          continue;
        }

        appendEvent(sessionId, {
          type: "tool.call",
          callId: call.toolCallId,
          toolName: call.toolName,
          args: call.input,
          capability: def.capability,
        });

        const { allowed } = await checkPermission(sessionId, {
          toolName: call.toolName,
          capability: def.capability,
          args: call.input,
        });

        if (!allowed) {
          appendEvent(sessionId, {
            type: "approval.requested",
            callId: call.toolCallId,
            capability: def.capability ?? "unknown",
            toolName: call.toolName,
            args: call.input,
          });

          const dropped = toolCalls.slice(toolCalls.indexOf(call) + 1);
          if (dropped.length) {
            console.warn(
              `Session ${sessionId}: pausing for approval of "${call.toolName}"; ` +
                `${dropped.map((c) => c.toolName).join(", ")} from the same turn will not run ` +
                `and must be re-requested after the decision.`
            );
          }

          setStatus(sessionId, "WAITING_FOR_CONFIRMATION");
          return; // pause the run — resume() re-enters runLoop after a decision
        }

        const { output, error } = await runWithSession(sessionId, () =>
          executeWithRetry(def, call.input, maxToolRetries)
        );
        if (error === undefined) {
          appendEvent(sessionId, { type: "tool.result", callId: call.toolCallId, result: output, isError: false });
        } else {
          appendEvent(sessionId, {
            type: "tool.result",
            callId: call.toolCallId,
            result: { error: error instanceof Error ? error.message : String(error) },
            isError: true,
          });
        }
      }

      // Steering pickup at this step boundary — a message sent mid-run is
      // already in the event log by the time buildMessages() runs on the
      // next iteration, so this call's real job is just advancing the
      // watermark for observability; no separate injection needed.
      const { newWatermark } = pickUpSteering(sessionId, steeringWatermark);
      steeringWatermark = newWatermark;
    }
  } catch (err) {
    if (opts.signal.aborted) {
      failRun(sessionId, "User stopped");
    } else {
      failRun(sessionId, err instanceof Error ? err.message : String(err));
    }
  }
}
