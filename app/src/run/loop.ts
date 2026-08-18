import { streamText, tool as aiTool, APICallError, RetryError, type LanguageModel, type ToolSet, type Schema } from "ai";
import { ZodError, type z } from "zod";
import { appendEvent, deleteDeltaRange } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";
import { buildMessages } from "./messages.ts";
import { runWithSession, currentAbortSignal } from "./context.ts";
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

// Permission check seam; the default (always allow) exists only so loop mechanics
// can be built/tested independently of the real classifier + capability pipeline.
export type PermissionCheck = (
  sessionId: string,
  toolCall: { toolName: string; description: string; capability: string | null; args: unknown }
) => Promise<{ allowed: boolean; reason?: string }>;

const defaultPermissionCheck: PermissionCheck = async () => ({ allowed: true });

// Retries transient failures only; a ZodError means the model's args didn't match
// the schema and will fail identically every time, so it's never retried.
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

// Shared by loop.ts's normal-turn tool calls and resume.ts's post-approval
// tool call, which otherwise duplicated this exactly — keeping it in one
// place means the tool.result event shape can't drift between the two.
export async function runToolAndRecordResult(
  sessionId: string,
  def: ToolDef,
  args: unknown,
  callId: string,
  maxToolRetries: number,
  signal?: AbortSignal
): Promise<void> {
  const { output, error } = await runWithSession(sessionId, () => executeWithRetry(def, args, maxToolRetries), signal);
  if (error === undefined) {
    appendEvent(sessionId, { type: "tool.result", callId, result: output, isError: false });
  } else {
    appendEvent(sessionId, {
      type: "tool.result",
      callId,
      result: { error: error instanceof Error ? error.message : String(error) },
      isError: true,
    });
  }
}

function toAiSdkTools(tools: ToolDef[]): ToolSet {
  const out: ToolSet = {};
  for (const t of tools) {
    // No `execute` here — tool calls are intercepted and run manually below so
    // permission gating can pause before execution.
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
  // Passed straight through to @ai-sdk/openai-compatible's reasoningEffort chat option — valid
  // values are per-model (see models/discovery.ts's ModelCapabilities.reasoningEffortOptions),
  // so this isn't validated here. Undefined/unsupported by the model: the provider just ignores it.
  reasoningEffort?: string;
}

export async function runLoop(sessionId: string, opts: RunLoopOptions): Promise<void> {
  const checkPermission = opts.checkPermission ?? defaultPermissionCheck;
  const toolsByName = new Map(opts.tools.map((t) => [t.name, t]));
  const aiSdkTools = toAiSdkTools(opts.tools);
  const agentConfig = (await loadConfig()).agent;
  const maxToolRetries = agentConfig?.max_tool_retries ?? 3;
  const maxModelRetries = agentConfig?.max_model_retries ?? 6;

  // One guard around the whole loop rather than per call site: everything that
  // can throw funnels through the same failRun() path.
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
        maxRetries: maxModelRetries,
        providerOptions: opts.reasoningEffort ? { openaiCompatible: { reasoningEffort: opts.reasoningEffort } } : undefined,
      });

      let text = "";
      let firstDeltaSeq: number | undefined;
      let lastDeltaSeq: number | undefined;
      const toolCalls: { toolCallId: string; toolName: string; input: unknown }[] = [];

      for await (const chunk of result.fullStream) {
        if (chunk.type === "text-delta") {
          text += chunk.text;
          const deltaEvent = appendEvent(sessionId, { type: "assistant.delta", text: chunk.text });
          firstDeltaSeq ??= deltaEvent.seq;
          lastDeltaSeq = deltaEvent.seq;
        } else if (chunk.type === "tool-call") {
          toolCalls.push({ toolCallId: chunk.toolCallId, toolName: chunk.toolName, input: chunk.input });
        } else if (chunk.type === "error") {
          throw chunk.error;
        }
      }

      // fullStream can end silently on abort with nothing thrown, so this must be
      // checked explicitly — the catch below won't see it.
      if (opts.signal.aborted) {
        failRun(sessionId, "User stopped");
        return;
      }

      if (text) {
        appendEvent(sessionId, { type: "assistant.message", text });
        // buildMessages() never replays assistant.delta once the turn's assistant.message has
        // landed (see messages.ts) — safe to drop immediately rather than let them accumulate.
        if (firstDeltaSeq !== undefined && lastDeltaSeq !== undefined) {
          deleteDeltaRange(sessionId, firstDeltaSeq, lastDeltaSeq);
        }
      }

      if (toolCalls.length === 0) {
        setStatus(sessionId, "FINISHED");
        return;
      }

      // Gated calls execute serially: at most one WAITING_FOR_CONFIRMATION per
      // session. Ungated calls in the batch run immediately in order; the tail
      // after a gated call is dropped (logged, not silent) and re-requested next turn.
      for (const call of toolCalls) {
        // A turn can produce several tool calls back-to-back with no streamText
        // call in between — the top-of-while(true) check alone would miss a
        // Stop that lands mid-batch, so re-check here too.
        if (opts.signal.aborted) {
          failRun(sessionId, "User stopped");
          return;
        }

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

        const { allowed, reason } = await checkPermission(sessionId, {
          toolName: call.toolName,
          description: def.description,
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
            reason,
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

        await runToolAndRecordResult(sessionId, def, call.input, call.toolCallId, maxToolRetries, opts.signal);
      }
    }
  } catch (err) {
    if (opts.signal.aborted) {
      failRun(sessionId, "User stopped");
    } else {
      failRun(sessionId, err instanceof Error ? err.message : String(err), classifyRetryable(err));
    }
  }
}

// streamText's own retry wrapper wraps the real cause in a RetryError once it gives up
// ("Failed after N attempts: ...") — reason "maxRetriesExceeded" only happens after every
// attempt hit an isRetryable error (see @ai-sdk's _retryWithExponentialBackoff), so it's the
// signal to use directly rather than re-deriving it from the wrapped .lastError. Exported for
// direct unit testing — constructing a real streamText failure end-to-end isn't practical here.
export function classifyRetryable(err: unknown): boolean | undefined {
  if (RetryError.isInstance(err)) return err.reason === "maxRetriesExceeded";
  if (APICallError.isInstance(err)) return err.isRetryable;
  return undefined;
}
