// Context-window budgeting: char/4 token estimates and the reserve/budget a history must fit in.
import type { ModelMessage } from "ai";
import { getModelCapabilities } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import type { ToolDef } from "./toolDef.ts";

export const DEFAULT_MAX_TOKENS = 4096;
export const DEFAULT_COMPACT_AT = 0.75;
// Flat per-tool allowance for the JSON-Schema wrapper the description text doesn't capture.
const SCHEMA_OVERHEAD_CHARS_PER_TOOL = 150;

const loggedUnknownContext = new Set<string>();
const loggedBadBudget = new Set<string>();

// Char/4 is enough for a budget boundary; a real tokenizer isn't worth the dependency.
export function estimateTokens(message: ModelMessage): number {
  const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
  return Math.ceil(text.length / 4);
}

// `system` is not part of `messages`, so its size (the Memory file is uncapped) is counted separately.
export function estimateSystemPromptTokens(system: string): number {
  return Math.ceil(system.length / 4);
}

export function estimateToolTokens(tool: Pick<ToolDef, "name" | "description">): number {
  return Math.ceil((tool.name.length + tool.description.length + SCHEMA_OVERHEAD_CHARS_PER_TOOL) / 4);
}

export function estimateToolOverheadTokens(tools: ToolDef[]): number {
  return tools.reduce((sum, t) => sum + estimateToolTokens(t), 0);
}

export class HistoryExceedsContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HistoryExceedsContextError";
  }
}

// A null budget means the window is unknown, so nothing is blocked. reportedHistoryTokens is the
// provider's own count from the previous turn (system and tools backed out); it wins when larger,
// since HTML and code tokenize denser than the char/4 estimate assumes.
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

// Room for the model's output (half of max_tokens, capped), widened to whatever [agent].compact_at
// leaves unused. Compacting at a fraction of the window is deliberate: quality drops well before the hard limit.
export function reserveTokensFor(contextLength: number, maxTokens: number, compactAt: number = DEFAULT_COMPACT_AT): number {
  const outputReserve = Math.min(maxTokens, Math.floor(contextLength / 2));
  const headroom = Math.floor(contextLength * (1 - Math.min(1, Math.max(0.1, compactAt))));
  return Math.max(outputReserve, headroom);
}

export async function resolveTokenBudget(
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
  const maxTokens = cfg.model?.max_tokens ?? DEFAULT_MAX_TOKENS;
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
