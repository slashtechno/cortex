// Per-session context-window usage for the chat UI's indicator, split by category using the same
// estimates the run loop uses to decide when to compact.
import { getSession } from "../db/sessions.ts";
import { getSnapshot } from "../db/events.ts";
import { getModelCapabilities } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import { describeAllTools, type ToolDescription } from "../tools/index.ts";
import { buildMessages, CONTENT_EVENT_TYPES } from "./messages.ts";
import {
  DEFAULT_MAX_TOKENS,
  estimateSystemPromptTokens,
  estimateTokens,
  estimateToolTokens,
  reserveTokensFor,
} from "./tokenBudget.ts";
import { buildSystemPrompt } from "./systemPrompt.ts";

export interface ContextCategory {
  key: string;
  label: string;
  tokens: number;
  count: number;
}

export interface ContextBreakdown {
  providerId: string;
  modelId: string;
  contextLength: number | null;
  reserveTokens: number;
  usedTokens: number;
  // True when usedTokens came from the provider's reported usage on the last turn, not the char/4 estimate.
  usedIsActual: boolean;
  freeTokens: number | null;
  messages: ContextCategory;
  tools: ContextCategory;
  toolsByCategory: ContextCategory[];
  system: ContextCategory;
}

function toolCategory(t: ToolDescription): { key: string; label: string } {
  if (t.source === "builtin") return { key: "builtin", label: "Built-in tools" };
  if (t.source === "skill") return { key: `skill:${t.sourceDetail}`, label: `Skill: ${t.sourceDetail}` };
  return { key: `mcp:${t.sourceDetail}`, label: `MCP: ${t.sourceDetail}` };
}

export async function computeContextBreakdown(sessionId: string): Promise<ContextBreakdown> {
  const session = getSession(sessionId);
  if (!session) throw new Error(`Unknown session ${sessionId}`);
  const providerId = session.provider;
  const modelId = session.model;

  const [{ contextLength }, cfg, allTools, systemPrompt] = await Promise.all([
    getModelCapabilities(providerId, modelId),
    loadConfig(),
    describeAllTools(),
    buildSystemPrompt(sessionId),
  ]);
  const maxTokens = cfg.model?.max_tokens ?? DEFAULT_MAX_TOKENS;
  const reserveTokens = contextLength !== null ? reserveTokensFor(contextLength, maxTokens, cfg.agent?.compact_at) : 0;
  const systemPromptTokens = estimateSystemPromptTokens(systemPrompt);

  const byCategory = new Map<string, ContextCategory>();
  let toolsTokens = 0;
  let toolsCount = 0;
  for (const t of allTools) {
    const { key, label } = toolCategory(t);
    const tokens = estimateToolTokens(t);
    toolsTokens += tokens;
    toolsCount++;
    const existing = byCategory.get(key);
    if (existing) {
      existing.tokens += tokens;
      existing.count++;
    } else {
      byCategory.set(key, { key, label, tokens, count: 1 });
    }
  }
  const toolsByCategory = [...byCategory.values()].sort((a, b) => b.tokens - a.tokens);

  // Prefer the provider's reported input tokens from the last turn over an estimate.
  const events = getSnapshot(sessionId);
  const lastUsage = events.findLast((e) => e.payload.type === "assistant.message")?.payload as
    | { type: "assistant.message"; usage?: { inputTokens?: number } }
    | undefined;
  const compactedThrough = events.findLast((e) => e.payload.type === "history.compacted")?.payload;
  const afterSeq = compactedThrough?.type === "history.compacted" ? compactedThrough.throughSeq : 0;
  const messagesCount = events.filter((e) => e.seq > afterSeq && CONTENT_EVENT_TYPES.has(e.payload.type)).length;

  let messagesTokens: number;
  let usedIsActual: boolean;
  if (lastUsage?.usage?.inputTokens !== undefined) {
    // The reported total includes tools and system prompt; back out their estimates to get history's share.
    messagesTokens = Math.max(lastUsage.usage.inputTokens - toolsTokens - systemPromptTokens, 0);
    usedIsActual = true;
  } else {
    const rebuilt = await buildMessages(sessionId, providerId, modelId, { checkBudget: false });
    messagesTokens = rebuilt.reduce((sum, m) => sum + estimateTokens(m), 0);
    usedIsActual = false;
  }

  const usedTokens = messagesTokens + toolsTokens + systemPromptTokens;
  const freeTokens = contextLength !== null ? Math.max(contextLength - reserveTokens - usedTokens, 0) : null;

  return {
    providerId,
    modelId,
    contextLength,
    reserveTokens,
    usedTokens,
    usedIsActual,
    freeTokens,
    messages: { key: "messages", label: "Messages", tokens: messagesTokens, count: messagesCount },
    tools: { key: "tools", label: "Tools", tokens: toolsTokens, count: toolsCount },
    toolsByCategory,
    system: { key: "system", label: "System prompt", tokens: systemPromptTokens, count: 1 },
  };
}
