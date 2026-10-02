import type { ModelMessage } from "ai";
import { readFile } from "node:fs/promises";
import { getSnapshot } from "../db/events.ts";
import { buildMessageContent } from "../attachments/attachments.ts";
import { getModelCapabilities, supportsVision } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import { resolveInSessionDir } from "../sessionData/store.ts";
import type { ToolDef } from "./loop.ts";

// Char-count / 4 — rough estimate, good enough for a trim boundary, not worth
// a real tokenizer dependency. Exported for run/contextBreakdown.ts, which falls back to this
// only when a session has no real provider-reported usage yet (see assistant.message's usage).
export function estimateTokens(message: ModelMessage): number {
  const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
  return Math.ceil(text.length / 4);
}

const loggedUnknownContext = new Set<string>();
const loggedBadBudget = new Set<string>();

// Shared by trimHistoryToBudget (head-trimming) and buildMessages' compaction slice — either
// one can cut history at a point that separates a tool-call from its tool-result, which is a
// hard API error for most providers. A tool-result surviving with no matching tool-call gets
// dropped; the reverse (surviving call, no result) is never dropped — that's either an
// already-complete pair or a genuinely pending call the next turn needs.
export function repairOrphanedToolResults(messages: ModelMessage[]): ModelMessage[] {
  const survivingCallIds = new Set<string>();
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type === "tool-call") survivingCallIds.add(part.toolCallId);
    }
  }

  return messages.filter((m) => {
    if (m.role !== "tool" || !Array.isArray(m.content)) return true;
    return m.content.every((part) => part.type !== "tool-result" || survivingCallIds.has(part.toolCallId));
  });
}

export class HistoryExceedsContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HistoryExceedsContextError";
  }
}

// History that no longer fits the model's context budget is a hard stop, not a silent
// drop-oldest-messages — see run/loop.ts, which catches this and either auto-compacts
// (config.toml's [agent].auto_compact) or fails the run pointing at the manual Compact action.
// tokenBudget === null (context window undetected, or no room left after reserving for output)
// means "can't judge this model, don't block" — unchanged from before this replaced trimming.
// reportedHistoryTokens: the provider's own count from the previous turn with system prompt and
// tool overhead backed out — real tokens, used when it's larger than the char/4 estimate (HTML
// and code tokenize denser than prose, so the estimate alone runs low exactly when it matters).
export function checkHistoryFitsBudget(
  messages: ModelMessage[],
  tokenBudget: number | null,
  reportedHistoryTokens?: number
): void {
  if (tokenBudget === null) return;
  const used = Math.max(
    messages.reduce((sum, m) => sum + estimateTokens(m), 0),
    reportedHistoryTokens ?? 0
  );
  if (used > tokenBudget) {
    throw new HistoryExceedsContextError(
      `Conversation history (~${used} estimated tokens) no longer fits this model's available ` +
        `context budget (~${tokenBudget} tokens).`
    );
  }
}

// Estimates the per-turn cost of tool definitions (sent on every turn regardless of history
// length, and varying a lot by mode). 150 is a flat per-tool allowance for the JSON-Schema
// wrapper that the description text alone doesn't capture.
const SCHEMA_OVERHEAD_CHARS_PER_TOOL = 150;

// Same char/4 estimate as estimateTokens, applied to run/systemPrompt.ts's assembled string
// directly rather than a ModelMessage — streamText's `system` param isn't part of the `messages`
// array resolveTokenBudget otherwise sums, so without this its cost (which grows with the Memory
// file's size, user-editable in Settings with no length cap) went uncounted and history could be
// judged as fitting when the actual request didn't.
export function estimateSystemPromptTokens(system: string): number {
  return Math.ceil(system.length / 4);
}

// Exported for run/contextBreakdown.ts's per-tool/per-category token breakdown — same estimate,
// applied to one tool instead of summed over a list.
export function estimateToolTokens(tool: Pick<ToolDef, "name" | "description">): number {
  return Math.ceil((tool.name.length + tool.description.length + SCHEMA_OVERHEAD_CHARS_PER_TOOL) / 4);
}

export function estimateToolOverheadTokens(tools: ToolDef[]): number {
  return tools.reduce((sum, t) => sum + estimateToolTokens(t), 0);
}

export const DEFAULT_COMPACT_AT = 0.75;

// Exported for run/contextBreakdown.ts — same reserve resolveTokenBudget below applies, factored
// out so both compute it identically: room for the model's output (half of max_tokens, capped at
// max_tokens), widened to whatever [agent].compact_at leaves unused. Compacting at a fraction of
// the window rather than at overflow is deliberate: model quality drops well before the hard
// limit, and no provider ever rejects a request at 75%.
export function reserveTokensFor(contextLength: number, maxTokens: number, compactAt: number = DEFAULT_COMPACT_AT): number {
  const outputReserve = Math.min(maxTokens, Math.floor(contextLength / 2));
  const headroom = Math.floor(contextLength * (1 - Math.min(1, Math.max(0.1, compactAt))));
  return Math.max(outputReserve, headroom);
}

async function resolveTokenBudget(
  providerId: string,
  modelId: string,
  tools: ToolDef[],
  systemPromptTokens: number
): Promise<{ budget: number | null; overhead: number }> {
  const { contextLength } = await getModelCapabilities(providerId, modelId);
  const overhead = estimateToolOverheadTokens(tools) + systemPromptTokens;
  if (contextLength === null) {
    const key = `${providerId}:${modelId}`;
    if (!loggedUnknownContext.has(key)) {
      loggedUnknownContext.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window not detected — full history always ` +
          `replayed for this model, with no over-budget check. It isn't listed in models.dev's catalog under ` +
          `this provider.`
      );
    }
    return { budget: null, overhead };
  }

  const cfg = await loadConfig();
  const maxTokens = cfg.model?.max_tokens ?? 4096;
  const reserve = reserveTokensFor(contextLength, maxTokens, cfg.agent?.compact_at ?? DEFAULT_COMPACT_AT);
  const budget = contextLength - reserve - overhead;

  if (budget <= 0) {
    const key = `${providerId}:${modelId}`;
    if (!loggedBadBudget.has(key)) {
      loggedBadBudget.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window (${contextLength}) leaves no room for ` +
          `history after reserving ${reserve} tokens for output — check [model].max_tokens. Full history always ` +
          `replayed, with no over-budget check.`
      );
    }
    return { budget: null, overhead };
  }
  return { budget, overhead };
}

// browser_screenshot stores its PNG on disk (see tools/browser.ts) and returns a relPath
// instead of inline base64 — read the bytes back here, at context-build time, rather than
// persist them. Checked by tool name since browser_screenshot is the only tool returning
// {mimeType, relPath} today.
async function buildToolResultOutput(sessionId: string, toolName: string, result: unknown, vision: boolean) {
  if (toolName !== "browser_screenshot" || typeof result !== "object" || result === null) {
    return { type: "json" as const, value: result as any };
  }
  const relPath = (result as Record<string, unknown>).relPath;
  if (typeof relPath !== "string") return { type: "json" as const, value: result as any };

  if (!vision) {
    return {
      type: "json" as const,
      value: {
        ...(result as Record<string, unknown>),
        relPath: "[screenshot omitted — this model has no vision support and can't see images. " +
          "Use browser_read for the page's text content, or browser_request_takeover if a human needs to look.]",
      },
    };
  }

  try {
    const bytes = await readFile(resolveInSessionDir(sessionId, relPath));
    return {
      type: "content" as const,
      value: [{ type: "file" as const, data: { type: "data" as const, data: bytes }, mediaType: "image/png" }],
    };
  } catch {
    return { type: "json" as const, value: { error: "screenshot file missing" } };
  }
}

// Reconstructs model-ready message history from the event log. Only durable
// events are replayed — assistant.delta chunks are transient streaming UI state.
//
// modelId decides, on every call, whether attachments re-render as vision content
// blocks: switching models mid-conversation changes whether previously-sent images
// show up, since only the workspace path is stored, never base64 bytes.
export async function buildMessages(
  sessionId: string,
  providerId: string,
  modelId: string,
  tools: ToolDef[] = [],
  // run/compact.ts sets this false: it calls buildMessages to gather what to summarize
  // PRECISELY because history no longer fits the budget, so the same check re-thrown from
  // inside the rescue path itself would make compaction fail in exactly the case it exists to
  // handle. Summarizing oversized history is the point — if it genuinely can't fit even for the
  // summarization call, the provider's own error is the right signal, not a pre-emptive local one.
  checkBudget = true,
  // run/loop.ts passes estimateSystemPromptTokens(system) here since streamText's `system` isn't
  // part of `messages` — every other caller (compact.ts, contextBreakdown.ts, tests) leaves this
  // at 0, same as before systemPrompt.ts existed.
  systemPromptTokens = 0,
  // run/compact.ts passes the boundary it's summarizing through, so the summary covers only what
  // gets replaced and not the tail kept verbatim after it.
  upToSeq?: number
): Promise<ModelMessage[]> {
  const allEvents = getSnapshot(sessionId);
  // The latest history.compacted event (if any) replaces everything through its throughSeq
  // with its summary — a pure read here, never written from this function (see routes/chat.ts's
  // POST /sessions/:id/compact, the only writer). The full event log itself is untouched; only
  // what gets sent to the model changes.
  let compactedSummary: string | null = null;
  let events = allEvents;
  for (let i = allEvents.length - 1; i >= 0; i--) {
    const p = allEvents[i]!.payload;
    if (p.type === "history.compacted") {
      compactedSummary = p.summary;
      events = allEvents.filter((e) => e.seq > p.throughSeq);
      break;
    }
  }

  if (upToSeq !== undefined) events = events.filter((e) => e.seq <= upToSeq);

  // Real usage from the newest turn since the compaction point (see checkHistoryFitsBudget).
  let reportedInputTokens: number | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i]!.payload;
    if (p.type === "assistant.message" && p.usage?.inputTokens !== undefined) {
      reportedInputTokens = p.usage.inputTokens;
      break;
    }
  }

  const messages: ModelMessage[] = [];
  if (compactedSummary !== null) {
    messages.push({ role: "user", content: `[Earlier conversation summary]\n\n${compactedSummary}` });
  }
  const toolNameByCallId = new Map<string, string>();
  const vision = await supportsVision(providerId, modelId);

  // A steering user.message can land mid-tool-call (tool.call(X) -> user.message ->
  // tool.result(X)) since the HTTP handler and the run loop race independently.
  // Replayed verbatim that puts a message between an open call and its result,
  // which the AI SDK's prompt converter hard-rejects. Defer any non-tool event
  // seen while calls are outstanding until they've all resolved.
  const pendingCallIds = new Set<string>();
  const deferred: (typeof events)[number][] = [];

  const processEvent = async (event: (typeof events)[number]) => {
    const p = event.payload;
    switch (p.type) {
      case "user.message": {
        // lateBy is stored as separate metadata (same "text is authored content, metadata is a
        // separate field" split as `source`/`interrupted`), but the model only ever sees
        // `content` — so the fact has to be folded in here, once, at the boundary where context
        // is built, or a late catch-up run gets the identical goal text it always got and still
        // opens with "Good morning" at 2pm. Just the fact, not an instruction on what to do with it.
        const text = p.lateBy ? `${p.text}\n\n(This scheduled run is firing ${p.lateBy} late.)` : p.text;
        const content = p.attachments?.length
          ? await buildMessageContent(sessionId, text, p.attachments, vision)
          : text;
        messages.push({ role: "user", content } as ModelMessage);
        break;
      }
      case "assistant.message":
        messages.push({ role: "assistant", content: p.text });
        break;
      case "tool.call":
        toolNameByCallId.set(p.callId, p.toolName);
        messages.push({
          role: "assistant",
          content: [
            { type: "tool-call", toolCallId: p.callId, toolName: p.toolName, input: p.args },
          ],
        });
        break;
      case "tool.result":
        messages.push({
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: p.callId,
              toolName: toolNameByCallId.get(p.callId) ?? "",
              output: await buildToolResultOutput(sessionId, toolNameByCallId.get(p.callId) ?? "", p.result, vision),
            },
          ],
        });
        break;
      default:
        break; // approval.*, session.*, process.*, error — not part of model context
    }
  };

  const flushDeferred = async () => {
    const toReplay = deferred.splice(0, deferred.length);
    for (const event of toReplay) await processEvent(event);
  };

  for (const event of events) {
    const p = event.payload;
    if (p.type === "tool.call") {
      pendingCallIds.add(p.callId);
      await processEvent(event);
    } else if (p.type === "tool.result") {
      pendingCallIds.delete(p.callId);
      await processEvent(event);
      if (pendingCallIds.size === 0) await flushDeferred();
    } else if (pendingCallIds.size > 0) {
      deferred.push(event);
    } else {
      await processEvent(event);
    }
  }
  // Flushes stragglers left by a call still open at the end of the log (e.g.
  // paused for approval) rather than silently dropping them from context.
  await flushDeferred();

  // A compaction's throughSeq can land between a tool-call and its tool-result (compact is only
  // callable while IDLE/FINISHED, which normally means no call is left open, but this is cheap
  // insurance against a stale/edge-case session state).
  const repaired = repairOrphanedToolResults(messages);

  if (checkBudget) {
    const { budget, overhead } = await resolveTokenBudget(providerId, modelId, tools, systemPromptTokens);
    const reportedHistory = reportedInputTokens !== undefined ? Math.max(0, reportedInputTokens - overhead) : undefined;
    checkHistoryFitsBudget(repaired, budget, reportedHistory);
  }
  return repaired;
}
