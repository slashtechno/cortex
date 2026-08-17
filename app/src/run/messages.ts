import type { ModelMessage } from "ai";
import { readFile } from "node:fs/promises";
import { getSnapshot } from "../db/events.ts";
import { getSession } from "../db/sessions.ts";
import { buildMessageContent } from "../attachments/attachments.ts";
import { getModelCapabilities, supportsVision } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import { resolveInSessionDir } from "../sessionData/store.ts";
import type { ToolDef } from "./loop.ts";

// Char-count / 4 — rough estimate, good enough for a trim boundary, not worth
// a real tokenizer dependency.
function estimateTokens(message: ModelMessage): number {
  const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
  return Math.ceil(text.length / 4);
}

const loggedUnknownContext = new Set<string>();
const loggedBadBudget = new Set<string>();

// Keeps the most recent messages that fit within tokenBudget, then repairs the
// one way head-trimming can break history: a tool-result surviving the cut while
// its originating tool-call got trimmed away is a hard API error for most
// providers. The reverse (surviving call, no result) is never dropped — that's
// either an already-complete pair or a genuinely pending call the next turn needs.
export function trimHistoryToBudget(messages: ModelMessage[], tokenBudget: number | null): ModelMessage[] {
  if (tokenBudget === null) return messages;

  if (messages.length === 0) return messages;

  // Always keeps at least the most recent message, even over budget — an empty
  // history is worse than a slightly-over-budget one.
  let used = 0;
  let cutIndex = messages.length - 1;
  for (let i = messages.length - 1; i >= 0; i--) {
    used += estimateTokens(messages[i]!);
    if (used > tokenBudget && i !== messages.length - 1) {
      cutIndex = i + 1;
      break;
    }
    cutIndex = i;
  }
  const sliced = messages.slice(cutIndex);

  const survivingCallIds = new Set<string>();
  for (const m of sliced) {
    if (!Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type === "tool-call") survivingCallIds.add(part.toolCallId);
    }
  }

  return sliced.filter((m) => {
    if (m.role !== "tool" || !Array.isArray(m.content)) return true;
    return m.content.every((part) => part.type !== "tool-result" || survivingCallIds.has(part.toolCallId));
  });
}

// Estimates the per-turn cost of tool definitions (sent on every turn
// regardless of history length, and varying a lot by mode) since there's no
// system prompt to otherwise account for it. 150 is a flat per-tool allowance
// for the JSON-Schema wrapper that the description text alone doesn't capture.
const SCHEMA_OVERHEAD_CHARS_PER_TOOL = 150;

function estimateToolOverheadTokens(tools: ToolDef[]): number {
  const descriptionChars = tools.reduce((sum, t) => sum + t.name.length + t.description.length, 0);
  return Math.ceil((descriptionChars + tools.length * SCHEMA_OVERHEAD_CHARS_PER_TOOL) / 4);
}

async function resolveTokenBudget(providerId: string, modelId: string, tools: ToolDef[]): Promise<number | null> {
  const { contextLength } = await getModelCapabilities(providerId, modelId);
  if (contextLength === null) {
    const key = `${providerId}:${modelId}`;
    if (!loggedUnknownContext.has(key)) {
      loggedUnknownContext.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window not detected — history trimming ` +
          `disabled for this model. It isn't listed in models.dev's catalog under this provider; other ` +
          `providers/models replay full history.`
      );
    }
    return null;
  }

  const cfg = await loadConfig();
  const maxTokens = cfg.model?.max_tokens ?? 4096;
  const reserve = Math.min(maxTokens, Math.floor(contextLength / 2));
  const budget = contextLength - reserve - estimateToolOverheadTokens(tools);

  if (budget <= 0) {
    const key = `${providerId}:${modelId}`;
    if (!loggedBadBudget.has(key)) {
      loggedBadBudget.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window (${contextLength}) leaves no room for ` +
          `history after reserving ${reserve} tokens for output — check [model].max_tokens. Trimming disabled.`
      );
    }
    return null;
  }
  return budget;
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
  tools: ToolDef[] = []
): Promise<ModelMessage[]> {
  const revertedToSeq = getSession(sessionId)?.revertedToSeq ?? null;
  const events = getSnapshot(sessionId).filter((e) => revertedToSeq === null || e.seq <= revertedToSeq);
  const messages: ModelMessage[] = [];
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
        const content = p.attachments?.length
          ? await buildMessageContent(sessionId, p.text, p.attachments, vision)
          : p.text;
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

  const tokenBudget = await resolveTokenBudget(providerId, modelId, tools);
  return trimHistoryToBudget(messages, tokenBudget);
}
