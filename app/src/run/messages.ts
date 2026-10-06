import type { ModelMessage } from "ai";
import { readFile } from "node:fs/promises";
import { getSnapshot } from "../db/events.ts";
import { buildMessageContent } from "../attachments/attachments.ts";
import { supportsVision } from "../models/discovery.ts";
import { confineInSessionDir } from "../sessionData/store.ts";
import type { ToolDef } from "./toolDef.ts";
import { checkHistoryFitsBudget, resolveTokenBudget } from "./tokenBudget.ts";

// Event types that become model context; compaction boundaries and context sizing count only these.
export const CONTENT_EVENT_TYPES: ReadonlySet<string> = new Set([
  "user.message",
  "assistant.message",
  "tool.call",
  "tool.result",
]);

// A cut (compaction slice) can separate a tool-call from its tool-result, which providers reject.
// Results whose call is gone are dropped; calls without results are kept (pending or already complete).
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

// browser_screenshot returns a relPath to a PNG on disk; the bytes are read back here at
// context-build time instead of being persisted in the event. It is the only tool with that shape.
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
    const bytes = await readFile(await confineInSessionDir(sessionId, relPath));
    return {
      type: "content" as const,
      value: [{ type: "file" as const, data: { type: "data" as const, data: bytes }, mediaType: "image/png" }],
    };
  } catch {
    return { type: "json" as const, value: { error: "screenshot file missing" } };
  }
}

export interface BuildMessagesOptions {
  tools?: ToolDef[];
  // compact.ts turns this off: it summarizes history precisely because it no longer fits the budget.
  checkBudget?: boolean;
  // streamText's `system` is not part of `messages`; runLoop passes its estimated size here.
  systemPromptTokens?: number;
  // compact.ts passes the boundary it summarizes through, so the summary excludes the verbatim tail.
  upToSeq?: number;
}

// Rebuilds model-ready messages from the durable events (deltas are never replayed). Attachments
// re-render per call for the current model's vision support: only the path is stored, never bytes.
export async function buildMessages(
  sessionId: string,
  providerId: string,
  modelId: string,
  { tools = [], checkBudget = true, systemPromptTokens = 0, upToSeq }: BuildMessagesOptions = {}
): Promise<ModelMessage[]> {
  const allEvents = getSnapshot(sessionId);
  // The latest history.compacted event replaces everything through its throughSeq with its summary;
  // the event log itself is untouched.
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

  // Provider-reported usage from the newest turn since the compaction point.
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
  const resultCallIds = new Set<string>();
  const vision = await supportsVision(providerId, modelId);

  // A steering user.message can land between a tool.call and its tool.result; replayed verbatim
  // the AI SDK rejects the prompt. Non-tool events seen while calls are open are deferred until they resolve.
  const pendingCallIds = new Set<string>();
  const deferred: (typeof events)[number][] = [];

  const processEvent = async (event: (typeof events)[number]) => {
    const p = event.payload;
    switch (p.type) {
      case "user.message": {
        // lateBy is metadata on the event; the model only sees content, so fold it in here.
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
        // First result wins: recovery closes an interrupted call, and a still-live tool may report late.
        if (resultCallIds.has(p.callId)) break;
        resultCallIds.add(p.callId);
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
  // A call still open at the end of the log (paused for approval) leaves deferred events to flush.
  await flushDeferred();

  // A compaction's throughSeq can land between a tool-call and its tool-result.
  const repaired = repairOrphanedToolResults(messages);

  if (checkBudget) {
    const { budget, overhead } = await resolveTokenBudget(providerId, modelId, tools, systemPromptTokens);
    const reportedHistory = reportedInputTokens !== undefined ? Math.max(0, reportedInputTokens - overhead) : undefined;
    checkHistoryFitsBudget(repaired, budget, reportedHistory);
  }
  return repaired;
}
