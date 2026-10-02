// Per-session context-window usage breakdown, for the chat UI's context indicator. Reuses the
// same math resolveTokenBudget()/estimateToolOverheadTokens() already compute to decide when to
// auto-compact (see messages.ts) — this module doesn't introduce a second way to size a prompt,
// it just exposes the existing one, split by category, to the browser.
import { getSession } from "../db/sessions.ts";
import { getSnapshot } from "../db/events.ts";
import { getModelCapabilities } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import { describeAllTools, type ToolDescription } from "../tools/index.ts";
import { buildMessages, estimateTokens, estimateToolTokens, estimateSystemPromptTokens, reserveTokensFor } from "./messages.ts";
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
  // true when usedTokens (and messages.tokens) came from the provider's own reported usage on
  // the last turn (assistant.message's usage field) rather than the char/4 estimate — the same
  // distinction messages.ts draws between a real number and a fallback guess.
  usedIsActual: boolean;
  freeTokens: number | null;
  messages: ContextCategory;
  tools: ContextCategory;
  toolsByCategory: ContextCategory[];
  // run/systemPrompt.ts's assembled prompt — same budget line item resolveTokenBudget subtracts
  // in messages.ts, surfaced here so a large Memory file's cost is visible, not just accounted for.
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
  const { providerId, modelId } = { providerId: session.provider, modelId: session.model };

  const [{ contextLength }, cfg, allTools, systemPrompt] = await Promise.all([
    getModelCapabilities(providerId, modelId),
    loadConfig(),
    describeAllTools(),
    buildSystemPrompt(sessionId),
  ]);
  const maxTokens = cfg.model?.max_tokens ?? 4096;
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

  // Prefer the last turn's REAL provider-reported usage over an estimate — it's the actual
  // number of input tokens that request contained, not a guess. Falls back to estimating the
  // full rebuilt history (same buildMessages() the run loop itself sends) when no assistant turn
  // has landed yet, or the provider didn't report usage for it.
  const lastUsage = getSnapshot(sessionId)
    .filter((e) => e.payload.type === "assistant.message")
    .at(-1)?.payload as { type: "assistant.message"; usage?: { inputTokens?: number } } | undefined;

  let messagesTokens: number;
  let messagesCount: number;
  let usedIsActual: boolean;
  if (lastUsage?.usage?.inputTokens !== undefined) {
    // The real total includes tools + system prompt + history together; back out the tool and
    // system-prompt estimates already computed above to get history's own share, rather than
    // double-estimating it too.
    messagesTokens = Math.max(lastUsage.usage.inputTokens - toolsTokens - systemPromptTokens, 0);
    messagesCount = getSnapshot(sessionId).filter((e) =>
      ["user.message", "assistant.message", "tool.call", "tool.result"].includes(e.payload.type)
    ).length;
    usedIsActual = true;
  } else {
    const rebuilt = await buildMessages(sessionId, providerId, modelId, [], false);
    messagesTokens = rebuilt.reduce((sum, m) => sum + estimateTokens(m), 0);
    messagesCount = rebuilt.length;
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
