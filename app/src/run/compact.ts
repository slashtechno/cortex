// Shared by the manual Compact route and runLoop's auto-compact.
import { generateText } from "ai";
import { appendEvent, getSnapshot } from "../db/events.ts";
import type { Event } from "@cortex/shared";
import { resolveModel, buildReasoningProviderOptions } from "../models/registry.ts";
import { loadConfig } from "../config/load.ts";
import { getModelCapabilities } from "../models/discovery.ts";
import { buildMessages, CONTENT_EVENT_TYPES } from "./messages.ts";
import { capToWindow } from "./tokenBudget.ts";

const SUMMARIZE_INSTRUCTION =
  "Summarize the conversation above for the purpose of continuing it later. Include the overall " +
  "goal, what's been done so far, key decisions made, and the current state — anything necessary " +
  "to pick the work back up without re-reading the full history. Be concise.";

export const DEFAULT_KEEP_RECENT_TOKENS = 20_000;

// The seq a compaction summarizes through, leaving roughly keepRecentTokens of the newest history
// verbatim. Never splits a tool.call from its tool.result.
export function chooseCompactionBoundary(
  events: Event[],
  keepRecentTokens: number = DEFAULT_KEEP_RECENT_TOKENS,
  afterSeq = 0
): number {
  const content = events.filter((e) => e.seq > afterSeq && CONTENT_EVENT_TYPES.has(e.payload.type));
  if (content.length === 0) return afterSeq;
  let kept = 0;
  let firstKept = content.length;
  for (let i = content.length - 1; i >= 0; i--) {
    kept += Math.ceil(JSON.stringify(content[i]!.payload).length / 4);
    if (kept > keepRecentTokens) break;
    firstKept = i;
  }
  // A kept tail can't start with a result whose call got summarized away.
  while (firstKept < content.length && content[firstKept]!.payload.type === "tool.result") firstKept++;
  if (firstKept === 0) return afterSeq;
  return content[firstKept - 1]!.seq;
}

// Returns null when there is nothing new since the last compaction; callers treat that as a no-op.
export async function compactSession(
  sessionId: string,
  providerId: string,
  modelId: string,
  signal?: AbortSignal,
  reasoningEffort?: string
): Promise<{ summary: string; throughSeq: number } | null> {
  const events = getSnapshot(sessionId);
  const lastCompacted = [...events].reverse().find((e) => e.payload.type === "history.compacted");
  const lastThroughSeq = lastCompacted?.payload.type === "history.compacted" ? lastCompacted.payload.throughSeq : 0;
  // The history.compacted marker is not content; counting it would re-compact forever.
  const newestContentSeq = events.reduce(
    (max, e) => (e.payload.type !== "history.compacted" && e.seq > max ? e.seq : max),
    0
  );
  if (newestContentSeq <= lastThroughSeq) return null;

  const { contextLength } = await getModelCapabilities(providerId, modelId);
  const keepRecent = capToWindow(
    (await loadConfig()).agent?.compact_keep_recent_tokens ?? DEFAULT_KEEP_RECENT_TOKENS,
    contextLength
  );
  // When everything new fits inside the kept tail, summarize all of it.
  const boundary = chooseCompactionBoundary(events, keepRecent, lastThroughSeq);
  const seq = boundary > lastThroughSeq ? boundary : newestContentSeq;

  const { model, kind } = await resolveModel(providerId, modelId, reasoningEffort);
  // Budget check skipped: compaction runs because history is over budget, so the check would fail it.
  const messages = await buildMessages(sessionId, providerId, modelId, { checkBudget: false, upToSeq: seq });

  const result = await generateText({
    model,
    abortSignal: signal,
    providerOptions: buildReasoningProviderOptions(kind, reasoningEffort),
    messages: [...messages, { role: "user", content: SUMMARIZE_INSTRUCTION }],
  });

  // An empty summary would replace the whole history the model sees.
  const summary = result.text.trim();
  if (!summary) throw new Error("The model returned an empty summary; history was left unchanged.");
  appendEvent(sessionId, { type: "history.compacted", summary, throughSeq: seq });
  return { summary, throughSeq: seq };
}
