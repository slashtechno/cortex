import { tool as aiTool, type LanguageModel, type ToolSet } from "ai";
import type { RunTrigger } from "@cortex/shared";
import { appendEvent, getSnapshot, latestHumanInputSeq } from "../db/events.ts";
import { setStatus } from "../db/sessions.ts";
import { buildMessages } from "./messages.ts";
import { HistoryExceedsContextError, estimateSystemPromptTokens } from "./tokenBudget.ts";
import { buildSystemPrompt } from "./systemPrompt.ts";
import { loadConfig } from "../config/load.ts";
import { failRun, USER_STOPPED, releaseSandbox } from "./failRun.ts";
import { buildReasoningProviderOptions, type ProviderKind } from "../models/registry.ts";
import { compactSession } from "./compact.ts";
import { judgeContinuation, shouldAutoContinue, CONTINUE_TEXT, MAX_AUTO_CONTINUES } from "./continuation.ts";
import { classifyNoToolCallEnd, classifyRetryable, isModelNotFoundError } from "./retryClassify.ts";
import { MAX_TOOL_RETRIES, executeToolCalls } from "./toolBatch.ts";
import { streamTurn } from "./turn.ts";
import type { PermissionCheck, ToolDef } from "./toolDef.ts";

const defaultPermissionCheck: PermissionCheck = async () => ({ allowed: true });

// A boolean. A config from before it was one holds "always", "automated" or "never": "never" reads as off, the others as on.
export function autoCompactEnabled(value: boolean | string | undefined): boolean {
  return value !== false && value !== "never";
}

// The newest message a person (or routine) wrote, never a synthetic continue.
function latestUserText(sessionId: string): string {
  const events = getSnapshot(sessionId);
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i]!.payload;
    if (p.type === "user.message" && p.source !== "continuation" && p.source !== "heartbeat") return p.text;
  }
  return "";
}

// Consecutive tool-using turns allowed without human input.
const MAX_STEPS = 100;
// Retries of a model call that fails with a transient error, with SDK backoff.
const MAX_MODEL_RETRIES = 6;
// Retries of a turn that was cut off, ended in an invalid tool call, or was empty.
const MAX_TRUNCATION_RETRIES = 2;

// No `execute`: calls are intercepted and run in toolBatch.ts so permission gating can pause first.
function toAiSdkTools(tools: ToolDef[]): ToolSet {
  const out: ToolSet = {};
  for (const t of tools) {
    out[t.name] = aiTool({ description: t.description, inputSchema: t.inputSchema });
  }
  return out;
}

export interface RunLoopOptions {
  model: LanguageModel;
  // The wire protocol `model` was resolved against; reasoning-effort options differ per protocol.
  providerKind: ProviderKind;
  providerId: string;
  modelId: string;
  tools: ToolDef[];
  signal: AbortSignal;
  checkPermission?: PermissionCheck;
  reasoningEffort?: string;
  // Why the run started.
  trigger: RunTrigger;
}

export async function runLoop(sessionId: string, opts: RunLoopOptions): Promise<void> {
  const checkPermission = opts.checkPermission ?? defaultPermissionCheck;
  const toolsByName = new Map(opts.tools.map((t) => [t.name, t]));
  const aiSdkTools = toAiSdkTools(opts.tools);
  const cfg = await loadConfig();
  const agentConfig = cfg.agent;
  const autoCompact = autoCompactEnabled(agentConfig?.auto_compact);
  const autoContinue = agentConfig?.auto_continue ?? "always";
  const idleTimeoutMs = (cfg.model?.timeout_s ?? 120) * 1000;

  // Retries of a truncated or invalid-call turn replay it with the partial text in context.
  let truncationRetries = 0;
  // One compaction per over-budget turn: if it still doesn't fit, fail instead of compacting forever.
  let autoCompactAttempted = false;
  // Consecutive text-only stops the continuation judge turned into continues.
  let autoContinues = 0;
  // Tool-using turns since a person last wrote or approved something.
  let steps = 0;
  let lastHumanSeq = latestHumanInputSeq(sessionId);

  // One guard around the whole loop: everything that can throw funnels through failRun.
  try {
    while (true) {
      if (opts.signal.aborted) {
        failRun(sessionId, USER_STOPPED);
        return;
      }

      // Rebuilt every turn (Memory and connected services change mid-run); its size counts against the history budget.
      const system = await buildSystemPrompt(sessionId);

      let messages;
      try {
        messages = await buildMessages(sessionId, opts.providerId, opts.modelId, {
          tools: opts.tools,
          systemPromptTokens: estimateSystemPromptTokens(system),
        });
      } catch (err) {
        if (!(err instanceof HistoryExceedsContextError)) throw err;

        if (autoCompact && !autoCompactAttempted) {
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

      const turn = await streamTurn({
        sessionId,
        model: opts.model,
        system,
        messages,
        aiSdkTools,
        toolsByName,
        signal: opts.signal,
        maxRetries: MAX_MODEL_RETRIES,
        maxOutputTokens: cfg.model?.max_tokens,
        providerOptions: buildReasoningProviderOptions(opts.providerKind, opts.reasoningEffort),
        idleTimeoutMs,
      });
      if (turn === null) {
        failRun(sessionId, USER_STOPPED);
        return;
      }

      if (turn.toolCalls.length === 0) {
        if (turn.invalidCalls > 0) {
          // The model saw the invalid-call errors; give it a bounded chance to call properly.
          if (truncationRetries < MAX_TRUNCATION_RETRIES) {
            truncationRetries++;
            console.warn(
              `Session ${sessionId}: model emitted ${turn.invalidCalls} invalid tool call(s) — ` +
                `retrying turn (${truncationRetries}/${MAX_TRUNCATION_RETRIES})`
            );
            continue;
          }
          failRun(sessionId, "Model repeatedly emitted invalid tool calls", false);
          return;
        }

        // Nothing to show and no call: often a tool call the provider could not parse. Ending here would
        // look like a clean finish with no answer.
        if (!turn.text.trim()) {
          if (truncationRetries < MAX_TRUNCATION_RETRIES) {
            truncationRetries++;
            console.warn(
              `Session ${sessionId}: model returned neither text nor a tool call — retrying turn (${truncationRetries}/${MAX_TRUNCATION_RETRIES})`
            );
            continue;
          }
          failRun(sessionId, "Model returned an empty response", false);
          return;
        }

        const end = classifyNoToolCallEnd(turn.finishReason);
        if (end.retry && truncationRetries < MAX_TRUNCATION_RETRIES) {
          truncationRetries++;
          console.warn(
            `Session ${sessionId}: turn ended with finishReason "${turn.finishReason ?? "none"}" and no ` +
              `tool calls — retrying (${truncationRetries}/${MAX_TRUNCATION_RETRIES})`
          );
          continue;
        }
        if (end.finished) {
          if (shouldAutoContinue(autoContinue, opts.trigger) && autoContinues < MAX_AUTO_CONTINUES) {
            if (await judgeContinuation(latestUserText(sessionId), turn.text, opts.signal, sessionId)) {
              autoContinues++;
              console.warn(`Session ${sessionId}: text-only stop judged unfinished — auto-continuing (${autoContinues}/${MAX_AUTO_CONTINUES})`);
              appendEvent(sessionId, { type: "user.message", text: CONTINUE_TEXT, source: "continuation" });
              continue;
            }
          }
          setStatus(sessionId, "FINISHED");
          releaseSandbox(sessionId, "FINISHED");
          return;
        }
        // Not retryable for the scheduler: a model that keeps truncating does so deterministically.
        failRun(
          sessionId,
          `Model generation ended abnormally with no tool calls (finishReason: ${turn.finishReason ?? "none"})`,
          false
        );
        return;
      }
      const humanSeq = latestHumanInputSeq(sessionId);
      if (humanSeq !== lastHumanSeq) {
        lastHumanSeq = humanSeq;
        steps = 0;
      }
      if (++steps > MAX_STEPS) {
        failRun(sessionId, `Stopped after ${MAX_STEPS} tool-using turns without new input. Resume or send a message to continue.`, false);
        return;
      }
      // A turn with real tool calls is healthy; reset the retry budgets.
      truncationRetries = 0;
      autoContinues = 0;
      autoCompactAttempted = false;

      const outcome = await executeToolCalls(sessionId, turn.toolCalls, {
        toolsByName,
        checkPermission,
        maxToolRetries: MAX_TOOL_RETRIES,
        signal: opts.signal,
      });
      if (outcome === "stopped") {
        failRun(sessionId, USER_STOPPED);
        return;
      }
      if (outcome === "paused") return;
    }
  } catch (err) {
    if (opts.signal.aborted) {
      failRun(sessionId, USER_STOPPED);
    } else if (isModelNotFoundError(err)) {
      // No automatic swap to a guessed successor model: the user pinned the default deliberately.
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
