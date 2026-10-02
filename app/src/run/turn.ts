import { streamText, type FinishReason, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { appendEvent, deleteDeltaRange } from "../db/events.ts";
import { ModelTimeoutError } from "./retryClassify.ts";
import type { PendingToolCall } from "./toolBatch.ts";
import type { ToolDef } from "./toolDef.ts";

export interface StreamTurnParams {
  sessionId: string;
  model: LanguageModel;
  system: string;
  messages: ModelMessage[];
  aiSdkTools: ToolSet;
  toolsByName: Map<string, ToolDef>;
  signal: AbortSignal;
  maxRetries: number;
  maxOutputTokens?: number;
  providerOptions?: Parameters<typeof streamText>[0]["providerOptions"];
  // The stream aborts after this long without a chunk. Slow but steady output never trips it.
  idleTimeoutMs: number;
}

export interface TurnResult {
  text: string;
  finishReason: FinishReason | undefined;
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;
  toolCalls: PendingToolCall[];
  // Calls whose arguments could not be parsed; already recorded as failed call/result pairs.
  invalidCalls: number;
}

// Streams one model turn into the event log. Returns null when the user stopped the run, and throws
// ModelTimeoutError when the provider went silent past idleTimeoutMs.
export async function streamTurn(p: StreamTurnParams): Promise<TurnResult | null> {
  const { sessionId } = p;
  const idle = new AbortController();
  let idleFired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const armIdleTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      idleFired = true;
      idle.abort();
    }, p.idleTimeoutMs);
  };

  let text = "";
  let reasoning = "";
  let reasoningStartedAt: number | undefined;
  let finishReason: FinishReason | undefined;
  let usage: TurnResult["usage"];
  let firstDeltaSeq: number | undefined;
  let lastDeltaSeq: number | undefined;
  let invalidCalls = 0;
  const toolCalls: PendingToolCall[] = [];

  armIdleTimer();
  try {
    const result = streamText({
      model: p.model,
      system: p.system,
      messages: p.messages,
      tools: p.aiSdkTools,
      abortSignal: AbortSignal.any([p.signal, idle.signal]),
      maxRetries: p.maxRetries,
      maxOutputTokens: p.maxOutputTokens,
      providerOptions: p.providerOptions,
    });

    for await (const chunk of result.fullStream) {
      armIdleTimer();
      if (chunk.type === "text-delta") {
        text += chunk.text;
        const delta = appendEvent(sessionId, { type: "assistant.delta", ephemeral: true, text: chunk.text });
        firstDeltaSeq ??= delta.seq;
        lastDeltaSeq = delta.seq;
      } else if (chunk.type === "reasoning-delta") {
        reasoningStartedAt ??= Date.now();
        reasoning += chunk.text;
        const delta = appendEvent(sessionId, { type: "assistant.reasoning_delta", ephemeral: true, text: chunk.text });
        firstDeltaSeq ??= delta.seq;
        lastDeltaSeq = delta.seq;
      } else if (chunk.type === "tool-call") {
        if (chunk.invalid) {
          // Unparsable arguments are recorded as a failed call so the model sees the error next turn.
          invalidCalls++;
          const errMsg =
            chunk.error instanceof Error ? chunk.error.message : "model output could not be parsed as tool arguments";
          appendEvent(sessionId, {
            type: "tool.call",
            callId: chunk.toolCallId,
            toolName: chunk.toolName,
            args: chunk.input,
            trust: p.toolsByName.get(chunk.toolName)?.trust ?? "sandboxed",
          });
          appendEvent(sessionId, {
            type: "tool.result",
            callId: chunk.toolCallId,
            result: { error: `Invalid tool call: ${errMsg}` },
            isError: true,
          });
        } else {
          toolCalls.push({ toolCallId: chunk.toolCallId, toolName: chunk.toolName, input: chunk.input });
        }
      } else if (chunk.type === "error") {
        throw chunk.error;
      } else if (chunk.type === "finish") {
        finishReason = chunk.finishReason;
        usage = {
          inputTokens: chunk.totalUsage?.inputTokens,
          outputTokens: chunk.totalUsage?.outputTokens,
          totalTokens: chunk.totalUsage?.totalTokens,
        };
      }
    }
  } catch (err) {
    if (idleFired && !p.signal.aborted) throw timeoutError(p.idleTimeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  // fullStream can end silently on abort with nothing thrown, so check explicitly.
  if (p.signal.aborted) return null;
  if (idleFired) throw timeoutError(p.idleTimeoutMs);

  // Deltas are display-only; once the final events land they can be dropped.
  if (reasoning) {
    appendEvent(sessionId, {
      type: "assistant.reasoning",
      text: reasoning,
      elapsedMs: reasoningStartedAt !== undefined ? Date.now() - reasoningStartedAt : undefined,
    });
  }
  if (text) appendEvent(sessionId, { type: "assistant.message", text, usage });
  if (firstDeltaSeq !== undefined && lastDeltaSeq !== undefined) {
    deleteDeltaRange(sessionId, firstDeltaSeq, lastDeltaSeq);
  }
  return { text, finishReason, usage, toolCalls, invalidCalls };
}

function timeoutError(idleTimeoutMs: number): ModelTimeoutError {
  return new ModelTimeoutError(`Model call timed out: no data from the provider for ${idleTimeoutMs / 1000}s.`);
}
