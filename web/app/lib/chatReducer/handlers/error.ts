import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";

// Previously dropped entirely (TEMP_REFACTOR_DUMP.md section 8) — both of the live instance's
// failed morning briefings ended in this event and neither was ever visible. `retryable` decides
// whether the retry affordance shows at all: a non-retryable failure (bad prompt, tool error,
// auth) won't be fixed by pressing retry.
export const error: EventHandler = (state, event, ctx) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  const p = event.payload;
  state.out.push({
    role: "error",
    message: p.message as string,
    retryable: p.retryable as boolean | undefined,
    seq: event.seq,
    retryTargetSeq: ctx.canEditOrRetry ? state.currentTurnAnchorSeq : undefined,
    onRetry: ctx.retryFrom,
  });
};
