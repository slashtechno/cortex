// Shared by routes/chat.ts's POST /sessions/:id/compact (on-demand, human-triggered) and
// run/loop.ts (auto-compact when history crosses [agent].compact_at of the context window)
// so the two call sites can't drift into different summarization behavior.
import { generateText } from "ai";
import { appendEvent, getSnapshot } from "../db/events.ts";
import type { Event } from "@cortex/shared";
import { resolveModel, buildReasoningProviderOptions } from "../models/registry.ts";
import { loadConfig } from "../config/load.ts";
import { buildMessages } from "./messages.ts";

const SUMMARIZE_INSTRUCTION =
  "Summarize the conversation above for the purpose of continuing it later. Include the overall " +
  "goal, what's been done so far, key decisions made, and the current state — anything necessary " +
  "to pick the work back up without re-reading the full history. Be concise.";

export const DEFAULT_KEEP_RECENT_TOKENS = 20_000;

const CONTENT_TYPES = new Set(["user.message", "assistant.message", "tool.call", "tool.result"]);

// The seq a compaction summarizes through, leaving roughly keepRecentTokens of the newest history
// verbatim: the model keeps the page refs, file paths and partial results it was just using
// instead of a paraphrase of them. Never splits a tool.call from its tool.result. Exported for
// unit tests.
export function chooseCompactionBoundary(
  events: Event[],
  keepRecentTokens: number = DEFAULT_KEEP_RECENT_TOKENS,
  afterSeq = 0
): number {
  const content = events.filter((e) => e.seq > afterSeq && CONTENT_TYPES.has(e.payload.type));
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

// Returns null when there's nothing new since the last compaction (or the session has no
// history yet) — callers treat that as a no-op, not an error.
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
  // A history.compacted event is itself a marker, not conversation content — counting it as
  // "new" would make every compaction see its own prior marker as unsummarized content and
  // re-compact forever, one no-op turn at a time. Only real content after throughSeq counts.
  const newestContentSeq = events.reduce(
    (max, e) => (e.payload.type !== "history.compacted" && e.seq > max ? e.seq : max),
    0
  );
  if (newestContentSeq <= lastThroughSeq) return null;

  const keepRecent = (await loadConfig()).agent?.compact_keep_recent_tokens ?? DEFAULT_KEEP_RECENT_TOKENS;
  // When everything new fits inside the kept tail there's nothing to leave verbatim — summarize
  // it all, as a manual Compact on a short conversation expects.
  const boundary = chooseCompactionBoundary(events, keepRecent, lastThroughSeq);
  const seq = boundary > lastThroughSeq ? boundary : newestContentSeq;

  const { model, kind } = await resolveModel(providerId, modelId, reasoningEffort);
  // Same context a normal turn would see, cut at the boundary — already compaction-aware, so
  // re-compacting summarizes the prior summary plus what's new since, not the raw log again.
  // Budget check skipped: this call runs precisely because history is over budget, so re-throwing
  // the same error from inside the rescue path would make compaction fail in the exact case it
  // exists to handle. If it genuinely can't fit even for this summarization call, generateText's
  // own provider error below is the right signal.
  const messages = await buildMessages(sessionId, providerId, modelId, [], false, 0, seq);

  const result = await generateText({
    model,
    abortSignal: signal,
    // Same reasoning effort the session's own turns use — a summarization call is otherwise a
    // silent divergence (session thinks, compaction doesn't) with no stated reason for it.
    providerOptions: buildReasoningProviderOptions(kind, reasoningEffort),
    messages: [...messages, { role: "user", content: SUMMARIZE_INSTRUCTION }],
  });

  // Written only now that the call has fully resolved — an aborted/failed call above never
  // reaches here, so a partial or missing summary can never land as a durable event.
  appendEvent(sessionId, { type: "history.compacted", summary: result.text, throughSeq: seq });
  return { summary: result.text, throughSeq: seq };
}
