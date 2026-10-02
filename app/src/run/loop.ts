import {
  streamText,
  tool as aiTool,
  APICallError,
  RetryError,
  type FinishReason,
  type LanguageModel,
  type ToolSet,
  type Schema,
} from "ai";
import { ZodError, type z } from "zod";
import type { ToolTrust } from "@cortex/shared";
import { appendEvent, deleteDeltaRange, getSnapshot } from "../db/events.ts";
import { setStatus, getSession } from "../db/sessions.ts";
import { buildMessages, HistoryExceedsContextError, estimateSystemPromptTokens } from "./messages.ts";
import { buildSystemPrompt } from "./systemPrompt.ts";
import { runWithSession, currentAbortSignal } from "./context.ts";
import { loadConfig } from "../config/load.ts";
import { failRun } from "./failRun.ts";
import { destroySandboxUnlessPinned } from "../sandbox/manager.ts";
import { buildReasoningProviderOptions, type ProviderKind } from "../models/registry.ts";
import { compactSession } from "./compact.ts";
import { limitToolResult, DEFAULT_MAX_TOOL_RESULT_CHARS } from "./toolResultLimit.ts";
import { judgeContinuation, shouldAutoContinue, CONTINUE_TEXT, DEFAULT_MAX_AUTO_CONTINUES } from "./continuation.ts";

// Distinct from a plain network error so classifyRetryable can recognize it without pattern-
// matching a message string — a stalled connection (open, no data) is exactly the same
// network-blip shape [agent].max_model_retries/the scheduler's same-day retry already exist to
// absorb, just detected via a timeout instead of a rejected request.
export class ModelTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelTimeoutError";
  }
}

export interface ToolDef {
  name: string;
  description: string;
  // Either a zod schema (built-in/skill tools) or an AI SDK jsonSchema()
  // wrapper (MCP-sourced tools, whose servers declare raw JSON Schema, not
  // zod — see mcp/toolAdapter.ts). Both satisfy AI SDK's tool() signature.
  inputSchema: z.ZodTypeAny | Schema<unknown>;
  // "sandboxed" = effects stay inside the session's own disposable sandbox (or app-local, session-
  // scoped storage) — never gated, regardless of destination. "egress" = crosses the sandbox's
  // network boundary with a real-world effect — classified per call on destination+payload (see
  // permissions/tiers.ts). Vault-secret access isn't a third trust value here: it's gated once at
  // skill-approval time (skills.dir_hash), independent of a tool's trust tier.
  trust: ToolTrust;
  // Only browser tools use this: the isolated throwaway browser is "sandboxed" (no login state,
  // disposable), but the SAME tool becomes "egress" the moment the session's real, logged-in
  // browser is active — resolved dynamically per call rather than as a fixed field, mirroring the
  // real distinction (identity/consequence), not the tool name.
  dynamicTrust?: (sessionId: string) => Promise<ToolTrust>;
  // A CAPTCHA/2FA/login wall needs an actual human action, not a trust decision — always pauses
  // regardless of trust tier or classifier result. Only browser_request_takeover sets this.
  alwaysRequiresHuman?: boolean;
  execute: (args: unknown) => Promise<unknown>;
}

// Permission check seam; the default (always allow) exists only so loop mechanics
// can be built/tested independently of the real classifier + tier pipeline.
export type PermissionCheck = (
  sessionId: string,
  toolCall: {
    toolName: string;
    description: string;
    trust: ToolTrust;
    dynamicTrust?: (sessionId: string) => Promise<ToolTrust>;
    alwaysRequiresHuman?: boolean;
    args: unknown;
  }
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
    // Capped BEFORE the event lands, so the durable record and model context are the same small
    // thing — see toolResultLimit.ts.
    const maxChars = (await loadConfig()).agent?.max_tool_result_chars ?? DEFAULT_MAX_TOOL_RESULT_CHARS;
    const result = await limitToolResult(callId, output, maxChars);
    appendEvent(sessionId, { type: "tool.result", callId, result, isError: false });
  } else {
    appendEvent(sessionId, {
      type: "tool.result",
      callId,
      result: { error: error instanceof Error ? error.message : String(error) },
      isError: true,
    });
  }
}

// --- No-tool-call turn endings -------------------------------------------------

export interface NoToolCallEnd {
  // True when the model legitimately chose to stop — the run is done (FINISHED).
  finished: boolean;
  // True when the end looks cut off and a bounded retry may let the model continue.
  retry: boolean;
  // failRun's retryable flag when the end is a failure (lets the scheduler retry transient ones).
  retryable: boolean;
}

// A text-only turn (no tool calls) can end several ways, and only 'stop' is a legitimate
// finish. 'length' means the model hit its output-token limit mid-generation; 'other' or a
// missing finish chunk means the stream ended abnormally; 'content-filter'/'error' mean the
// provider refused the response. The loop retries the cut-off cases a bounded number of
// times (the partial text stays in context, so the model continues rather than restarts)
// before failing the run — never silently marking it FINISHED.
//
// retryable is deliberately false for these: the in-run retry above is the chance a transient
// glitch gets to recover (network blips already took the thrown-error path with their own
// retryable classification), so a still-truncating model is deterministic — the scheduler's
// retryLaterIfTransientFailure would otherwise reschedule a doomed job every 30 minutes
// forever.
// "always" auto-compacts every trigger (Pi's own default behavior — proactively keep going,
// never stop and wait for a human). "automated" auto-compacts only scheduled/heartbeat runs —
// nothing watches those the way a human watches a chat — and leaves chat runs to fail clearly,
// since a human is right there to act on it. "never" always fails clearly, no exceptions.
export function shouldAutoCompact(
  autoCompact: "never" | "automated" | "always",
  trigger: "chat" | "scheduled" | "heartbeat"
): boolean {
  return autoCompact === "always" || (autoCompact === "automated" && trigger !== "chat");
}

export function classifyNoToolCallEnd(finishReason: FinishReason | undefined): NoToolCallEnd {
  if (finishReason === "stop") {
    return { finished: true, retry: false, retryable: false };
  }
  if (finishReason === "length" || finishReason === "other" || finishReason === undefined) {
    return { finished: false, retry: true, retryable: false };
  }
  // 'content-filter', 'error', or 'tool-calls' with no calls captured — retrying won't help.
  return { finished: false, retry: false, retryable: false };
}

// The newest message a person (or routine) actually wrote — never a synthetic continue — so the
// judge sees what the model was asked to do.
function latestUserText(sessionId: string): string {
  const events = getSnapshot(sessionId);
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i]!.payload;
    if (p.type === "user.message" && p.source !== "continuation" && p.source !== "heartbeat") return p.text;
  }
  return "";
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
  // Which wire protocol `model` was resolved against (models/registry.ts's resolveModel) —
  // reasoning-effort passthrough is shaped differently per protocol, so the call site needs
  // this to build the right providerOptions instead of assuming one provider's namespace.
  providerKind: ProviderKind;
  providerId: string;
  modelId: string;
  tools: ToolDef[];
  signal: AbortSignal;
  checkPermission?: PermissionCheck;
  // Effort level (per-model — see models/discovery.ts's ModelCapabilities.reasoningEffortOptions)
  // mapped to the resolved provider's own reasoning option by buildReasoningProviderOptions.
  // Undefined/unsupported by the model: the provider just ignores it.
  reasoningEffort?: string;
  // Why this run started (db/sessions.ts's Session.trigger) — decides how a
  // HistoryExceedsContextError is handled (see [agent].auto_compact): a chat run has a human
  // present to act on a clear failure, a scheduled/heartbeat run doesn't.
  trigger: "chat" | "scheduled" | "heartbeat";
}

export async function runLoop(sessionId: string, opts: RunLoopOptions): Promise<void> {
  const checkPermission = opts.checkPermission ?? defaultPermissionCheck;
  const toolsByName = new Map(opts.tools.map((t) => [t.name, t]));
  const aiSdkTools = toAiSdkTools(opts.tools);
  const cfg = await loadConfig();
  const agentConfig = cfg.agent;
  const maxToolRetries = agentConfig?.max_tool_retries ?? 3;
  const maxModelRetries = agentConfig?.max_model_retries ?? 6;
  const maxTruncationRetries = agentConfig?.max_truncation_retries ?? 2;
  // Turn-level retry budget for truncated/trailing-off/invalid model output (see
  // classifyNoToolCallEnd) — each retry replays the turn with the previous partial text in
  // context, so the model continues rather than starting over. Reset on any turn that
  // produced tool calls.
  let truncationRetries = 0;
  const autoCompact = agentConfig?.auto_compact ?? "always";
  // Bounded to once per turn, not once per HistoryExceedsContextError: a single compaction that
  // still leaves history over budget (e.g. the newest content alone is oversized) must fail
  // instead of retrying the same compact forever. Reset on a healthy turn so a multi-day run can
  // compact again once it has moved on.
  let autoCompactAttempted = false;
  const autoContinue = agentConfig?.auto_continue ?? "always";
  const maxAutoContinues = agentConfig?.max_auto_continues ?? DEFAULT_MAX_AUTO_CONTINUES;
  // Consecutive text-only stops the judge (continuation.ts) has turned into continues; reset on
  // any turn with real tool calls, like a Stop hook's block cap.
  let autoContinues = 0;

  // One guard around the whole loop rather than per call site: everything that
  // can throw funnels through the same failRun() path.
  try {
    while (true) {
      if (opts.signal.aborted) {
        failRun(sessionId, "User stopped");
        return;
      }

      // Built before buildMessages() (not right before streamText, where it lived originally) so
      // its own token cost — which grows with the Memory file's user-editable, uncapped size —
      // is counted against the same budget buildMessages checks history against, instead of
      // silently going uncounted (see estimateSystemPromptTokens's comment). Still rebuilt fresh
      // every turn, never hoisted above the while loop — see systemPrompt.ts's header comment.
      const system = await buildSystemPrompt(sessionId);
      const systemPromptTokens = estimateSystemPromptTokens(system);

      let messages;
      try {
        messages = await buildMessages(sessionId, opts.providerId, opts.modelId, opts.tools, true, systemPromptTokens);
      } catch (err) {
        if (!(err instanceof HistoryExceedsContextError)) throw err;

        if (shouldAutoCompact(autoCompact, opts.trigger) && !autoCompactAttempted) {
          autoCompactAttempted = true;
          try {
            const compacted = await compactSession(
              sessionId,
              opts.providerId,
              opts.modelId,
              opts.signal,
              opts.reasoningEffort
            );
            if (compacted) {
              console.warn(
                `Session ${sessionId}: auto-compacted history (trigger="${opts.trigger}") to stay within context budget.`
              );
              continue;
            }
          } catch (compactErr) {
            console.warn(`Session ${sessionId}: auto-compact attempt failed, falling back to a hard failure:`, compactErr);
          }
        }
        failRun(sessionId, `${err.message} Run Compact to continue.`, false);
        return;
      }

      // A connection that's open but never sends a response (no data at all) leaves fullStream's
      // async iterator pending forever — streamText's own maxRetries only fires on a REJECTED
      // call, never on one that's simply hanging, and opts.signal only aborts on an explicit
      // user Stop. Without this, a stalled upstream leaves the session stuck at RUNNING
      // indefinitely with nothing to notice or recover it — exactly the failure mode this
      // project's own resilience principle rules out. Fresh per turn (not hoisted above the
      // while loop): an AbortSignal.timeout fires once and stays fired, so reusing one across
      // retried/compacted turns would abort every turn after the first.
      const modelTimeoutMs = (cfg.model?.timeout_s ?? 120) * 1000;
      const timeoutSignal = AbortSignal.timeout(modelTimeoutMs);
      const result = streamText({
        model: opts.model,
        system,
        messages,
        tools: aiSdkTools,
        abortSignal: AbortSignal.any([opts.signal, timeoutSignal]),
        maxRetries: maxModelRetries,
        // Honor [model].max_tokens (config.toml) — previously read only for history-trim
        // headroom (messages.ts), never sent to the model, so turns ran against whatever
        // default output cap the provider applied and could get cut off mid-intent; a
        // truncated turn then read as a clean finish (see classifyNoToolCallEnd).
        maxOutputTokens: cfg.model?.max_tokens,
        providerOptions: buildReasoningProviderOptions(opts.providerKind, opts.reasoningEffort),
      });

      let text = "";
      let reasoning = "";
      let reasoningStartedAt: number | undefined;
      let finishReason: FinishReason | undefined;
      let usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;
      let firstDeltaSeq: number | undefined;
      let lastDeltaSeq: number | undefined;
      const toolCalls: { toolCallId: string; toolName: string; input: unknown }[] = [];
      // Invalid tool calls (unparsable args) are recorded as failed results — never executed —
      // and the turn is retried against the same budget as truncation.
      let invalidCallsThisTurn = 0;

      for await (const chunk of result.fullStream) {
        if (chunk.type === "text-delta") {
          text += chunk.text;
          const deltaEvent = appendEvent(sessionId, { type: "assistant.delta", ephemeral: true, text: chunk.text });
          firstDeltaSeq ??= deltaEvent.seq;
          lastDeltaSeq = deltaEvent.seq;
        } else if (chunk.type === "reasoning-delta") {
          // Display-only — see shared/src/events.ts's AssistantReasoningEvent for why this
          // never gets replayed back into model context.
          reasoningStartedAt ??= Date.now();
          reasoning += chunk.text;
          const deltaEvent = appendEvent(sessionId, { type: "assistant.reasoning_delta", ephemeral: true, text: chunk.text });
          firstDeltaSeq ??= deltaEvent.seq;
          lastDeltaSeq = deltaEvent.seq;
        } else if (chunk.type === "tool-call") {
          if (chunk.invalid) {
            // The SDK surfaces unparsable tool calls as invalid rather than throwing; record
            // them as failed calls (same shape as the unknown-tool path below) so the model
            // sees the error next turn and corrects, instead of executing garbage args.
            invalidCallsThisTurn++;
            const errMsg =
              chunk.error instanceof Error ? chunk.error.message : "model output could not be parsed as tool arguments";
            appendEvent(sessionId, {
              type: "tool.call",
              callId: chunk.toolCallId,
              toolName: chunk.toolName,
              args: chunk.input,
              trust: toolsByName.get(chunk.toolName)?.trust ?? "sandboxed",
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

      // fullStream can end silently on abort with nothing thrown, so this must be
      // checked explicitly — the catch below won't see it.
      if (opts.signal.aborted) {
        failRun(sessionId, "User stopped");
        return;
      }
      if (timeoutSignal.aborted) {
        throw new ModelTimeoutError(
          `Model call timed out after ${modelTimeoutMs / 1000}s with no response from the provider.`
        );
      }

      // buildMessages() never replays assistant.delta/assistant.reasoning_delta once the turn's
      // assistant.message/assistant.reasoning has landed (see messages.ts) — safe to drop
      // immediately rather than let them accumulate.
      if (reasoning) {
        appendEvent(sessionId, {
          type: "assistant.reasoning",
          text: reasoning,
          elapsedMs: reasoningStartedAt !== undefined ? Date.now() - reasoningStartedAt : undefined,
        });
      }
      if (text) {
        appendEvent(sessionId, { type: "assistant.message", text, usage });
      }
      if (firstDeltaSeq !== undefined && lastDeltaSeq !== undefined) {
        deleteDeltaRange(sessionId, firstDeltaSeq, lastDeltaSeq);
      }

      if (toolCalls.length === 0) {
        if (invalidCallsThisTurn > 0) {
          // The model saw the invalid-call errors; give it a bounded chance to call properly.
          if (truncationRetries < maxTruncationRetries) {
            truncationRetries++;
            console.warn(
              `Session ${sessionId}: model emitted ${invalidCallsThisTurn} invalid tool call(s) — ` +
                `retrying turn (${truncationRetries}/${maxTruncationRetries})`
            );
            continue;
          }
          failRun(sessionId, "Model repeatedly emitted invalid tool calls", false);
          return;
        }

        const end = classifyNoToolCallEnd(finishReason);
        if (end.retry && truncationRetries < maxTruncationRetries) {
          truncationRetries++;
          console.warn(
            `Session ${sessionId}: turn ended with finishReason "${finishReason ?? "none"}" and no ` +
              `tool calls — retrying (${truncationRetries}/${maxTruncationRetries})`
          );
          continue;
        }
        if (end.finished) {
          if (shouldAutoContinue(autoContinue, opts.trigger) && autoContinues < maxAutoContinues) {
            if (await judgeContinuation(latestUserText(sessionId), text, opts.signal, sessionId)) {
              autoContinues++;
              console.warn(`Session ${sessionId}: text-only stop judged unfinished — auto-continuing (${autoContinues}/${maxAutoContinues})`);
              appendEvent(sessionId, { type: "user.message", text: CONTINUE_TEXT, source: "continuation" });
              continue;
            }
          }
          setStatus(sessionId, "FINISHED");
          void destroySandboxUnlessPinned(sessionId, "FINISHED").catch((err) =>
            console.error(`Session ${sessionId}: failed to tear down sandbox on FINISHED:`, err)
          );
          return;
        }
        failRun(
          sessionId,
          `Model generation ended abnormally with no tool calls (finishReason: ${finishReason ?? "none"})`,
          end.retryable
        );
        return;
      }
      // A turn with real tool calls is a healthy turn — reset the retry budgets.
      truncationRetries = 0;
      autoContinues = 0;
      autoCompactAttempted = false;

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

        const effectiveTrust = def.dynamicTrust ? await def.dynamicTrust(sessionId) : def.trust;

        appendEvent(sessionId, {
          type: "tool.call",
          callId: call.toolCallId,
          toolName: call.toolName,
          args: call.input,
          trust: effectiveTrust,
        });

        const { allowed, reason } = await checkPermission(sessionId, {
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

          const dropped = toolCalls.slice(toolCalls.indexOf(call) + 1);
          if (dropped.length) {
            console.warn(
              `Session ${sessionId}: pausing for approval of "${call.toolName}"; ` +
                `${dropped.map((c) => c.toolName).join(", ")} from the same turn will not run ` +
                `and must be re-requested after the decision.`
            );
          }

          setStatus(sessionId, "WAITING_FOR_CONFIRMATION");
          // ensureSandbox recreates lazily on demand (see sandbox/manager.ts) — a resumed run that
          // calls workspace_exec/spawn_process again just pays a fresh container start, and the
          // workspace itself lives on the shared volume, not in the container, so nothing is lost.
          void destroySandboxUnlessPinned(sessionId, "WAITING_FOR_CONFIRMATION").catch((err) =>
            console.error(`Session ${sessionId}: failed to tear down sandbox on WAITING_FOR_CONFIRMATION:`, err)
          );
          return; // pause the run — resume() re-enters runLoop after a decision
        }

        await runToolAndRecordResult(sessionId, def, call.input, call.toolCallId, maxToolRetries, opts.signal);
      }
    }
  } catch (err) {
    if (opts.signal.aborted) {
      failRun(sessionId, "User stopped");
    } else if (isModelNotFoundError(err)) {
      // Deliberately detect-and-surface, not auto-swap to a guessed replacement model: models.dev
      // (models/discovery.ts) has no "recommended successor" field, so picking one would be a
      // heuristic Cortex can't stand behind, on a knob (default model) the user pinned deliberately.
      failRun(
        sessionId,
        `Model "${opts.modelId}" from provider "${opts.providerId}" is no longer available. Pick a different model in Settings.`,
        false
      );
    } else {
      failRun(sessionId, err instanceof Error ? err.message : String(err), classifyRetryable(err));
    }
  }
}

// A 404 from the provider's own completions endpoint — the standard shape across every
// OpenAI-compatible and Ollama-native provider this project talks to (models/registry.ts) for
// "that model id doesn't exist," whether it was retired or was never valid. Exported for direct
// unit testing, same as classifyRetryable.
export function isModelNotFoundError(err: unknown): boolean {
  return APICallError.isInstance(err) && err.statusCode === 404;
}

// streamText's own retry wrapper wraps the real cause in a RetryError once it gives up
// ("Failed after N attempts: ...") — reason "maxRetriesExceeded" only happens after every
// attempt hit an isRetryable error (see @ai-sdk's _retryWithExponentialBackoff), so it's the
// signal to use directly rather than re-deriving it from the wrapped .lastError. Exported for
// direct unit testing — constructing a real streamText failure end-to-end isn't practical here.
export function classifyRetryable(err: unknown): boolean | undefined {
  if (err instanceof ModelTimeoutError) return true;
  if (RetryError.isInstance(err)) return err.reason === "maxRetriesExceeded";
  if (APICallError.isInstance(err)) return err.isRetryable;
  return undefined;
}
