// Shared by every handler that starts a new bubble mid-stream (user.message, tool.call,
// artifact) — an in-progress delta/reasoning buffer must land as its own bubble before the new
// one is pushed, or the streaming text gets silently absorbed into whatever comes next.
import type { ChatReducerState } from "./types.ts";

export function flushDelta(state: ChatReducerState, fallbackSeq: number) {
  if (!state.pendingDelta) return;
  state.out.push({
    role: "assistant",
    text: state.pendingDelta,
    streaming: true,
    seq: state.pendingDeltaSeq ?? fallbackSeq,
  });
  state.pendingDelta = "";
  state.pendingDeltaSeq = undefined;
}

// Reasoning is its own bubble (see MessageBubble.tsx), flushed at the same turn boundaries as
// flushDelta — a stray in-progress trace (the run was aborted before its final
// assistant.reasoning event landed) still renders instead of silently vanishing.
export function flushReasoning(state: ChatReducerState, fallbackSeq: number) {
  if (!state.pendingReasoning) return;
  state.out.push({
    role: "reasoning",
    text: state.pendingReasoning,
    streaming: true,
    seq: state.pendingReasoningSeq ?? fallbackSeq,
  });
  state.pendingReasoning = "";
  state.pendingReasoningSeq = undefined;
}
