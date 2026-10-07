// One handler per event type, checked against shared/src/events.ts's EventType union: a new
// event type without a handler is a compile error. registry.test.ts repeats the check at runtime.
import type { ChatReducerContext, EventHandler, EventHandlers, ReducerEvent } from "./types.ts";
import { createReducerState } from "./types.ts";
import { flushPending } from "./flush.ts";
import { userMessage } from "./handlers/userMessage.ts";
import { assistantDelta } from "./handlers/assistantDelta.ts";
import { assistantReasoningDelta } from "./handlers/assistantReasoningDelta.ts";
import { assistantReasoning } from "./handlers/assistantReasoning.ts";
import { assistantMessage } from "./handlers/assistantMessage.ts";
import { toolCall } from "./handlers/toolCall.ts";
import { toolResult } from "./handlers/toolResult.ts";
import { artifact } from "./handlers/artifact.ts";
import { error } from "./handlers/error.ts";
import { historyCompacted } from "./handlers/historyCompacted.ts";
import { approvalDecided } from "./handlers/approvalDecided.ts";
import { egressDecided, egressDenied } from "./handlers/egress.ts";
import { sessionInterrupted } from "./handlers/sessionInterrupted.ts";
import { processSpawned } from "./handlers/processSpawned.ts";
import { secretLeakBlocked } from "./handlers/secretLeakBlocked.ts";
import { approvalRequested, historyTruncated, sessionStatusChanged, secretUsed } from "./handlers/noop.ts";

export const EVENT_HANDLERS = {
  "user.message": userMessage,
  "assistant.delta": assistantDelta,
  "assistant.reasoning_delta": assistantReasoningDelta,
  "assistant.reasoning": assistantReasoning,
  "assistant.message": assistantMessage,
  "tool.call": toolCall,
  "tool.result": toolResult,
  artifact: artifact,
  error: error,
  "history.compacted": historyCompacted,
  "history.truncated": historyTruncated,
  "approval.decided": approvalDecided,
  "egress.denied": egressDenied,
  "egress.decided": egressDecided,
  "session.interrupted": sessionInterrupted,
  "process.spawned": processSpawned,
  "approval.requested": approvalRequested,
  "session.status_changed": sessionStatusChanged,
  "secret.leak_blocked": secretLeakBlocked,
  "secret.used": secretUsed,
} satisfies EventHandlers;

export function reduceEvents(events: ReducerEvent[], ctx: ChatReducerContext) {
  const state = createReducerState();
  for (const event of events) {
    const handler = EVENT_HANDLERS[event.payload.type] as EventHandler | undefined;
    handler?.(state, event, ctx);
  }
  const lastSeq = events[events.length - 1]?.seq ?? 0;
  flushPending(state, lastSeq);
  return { bubbles: state.out, filesRefreshKey: state.filesRefreshKey };
}
