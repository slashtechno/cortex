// Shared by routes/chat.ts's POST /sessions/:id/compact (on-demand, human-triggered) and
// run/loop.ts (auto-compact for scheduled/heartbeat runs — see [agent].auto_compact in
// config.toml) so the two call sites can't drift into different summarization behavior.
import { generateText } from "ai";
import { appendEvent, getSnapshot } from "../db/events.ts";
import { resolveModel, buildReasoningProviderOptions } from "../models/registry.ts";
import { buildMessages } from "./messages.ts";

const SUMMARIZE_INSTRUCTION =
  "Summarize the conversation above for the purpose of continuing it later. Include the overall " +
  "goal, what's been done so far, key decisions made, and the current state — anything necessary " +
  "to pick the work back up without re-reading the full history. Be concise.";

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
  const throughSeq = lastCompacted?.payload.type === "history.compacted" ? lastCompacted.payload.throughSeq : 0;
  // A history.compacted event is itself a marker, not conversation content — counting it as
  // "new" would make every compaction see its own prior marker as unsummarized content and
  // re-compact forever, one no-op turn at a time. Only real content after throughSeq counts.
  const newestContentSeq = events.reduce(
    (max, e) => (e.payload.type !== "history.compacted" && e.seq > max ? e.seq : max),
    0
  );
  if (newestContentSeq <= throughSeq) return null;
  const seq = newestContentSeq;

  const { model, kind } = await resolveModel(providerId, modelId, reasoningEffort);
  // Same context a normal turn would see — already compaction-aware, so re-compacting
  // summarizes the prior summary plus what's new since, not the raw log again. Budget check
  // skipped: this call runs precisely because history is over budget, so re-throwing the same
  // error from inside the rescue path would make compaction fail in the exact case it exists to
  // handle. If it genuinely can't fit even for this summarization call, generateText's own
  // provider error below is the right signal.
  const messages = await buildMessages(sessionId, providerId, modelId, [], false);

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
