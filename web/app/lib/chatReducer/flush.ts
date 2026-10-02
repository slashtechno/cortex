import type { ChatReducerContext, ChatReducerState } from "./types.ts";
import type { Bubble, DividerBubbleData } from "./bubbles.ts";

// A new bubble must not be pushed while streaming text is pending, or that text would be
// absorbed into whatever comes next.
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

// A trace left over from an aborted run (no final assistant.reasoning arrived) still renders.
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

export function flushPending(state: ChatReducerState, seq: number) {
  flushDelta(state, seq);
  flushReasoning(state, seq);
}

/** Retry fields for a bubble in the current turn. */
export function retryFields(state: ChatReducerState, ctx: ChatReducerContext) {
  return {
    retryTargetSeq: ctx.canEditOrRetry ? state.currentTurnAnchorSeq : undefined,
    onRetry: ctx.retryFrom,
  } satisfies Pick<Bubble, "retryTargetSeq" | "onRetry">;
}

export function pushDivider(state: ChatReducerState, seq: number, label: string, detail?: string) {
  flushPending(state, seq);
  const divider: DividerBubbleData = { role: "divider", label, detail, seq };
  state.out.push(divider);
}
