// One handler per event type (see ./handlers/), registered here and checked against
// shared/src/events.ts's EventType union via the `satisfies` below — adding a new event type
// without adding a handler here is a compile error, not a silently-dropped bubble. Runtime
// coverage (in case the union and this map ever drift, e.g. through a build that skips
// typechecking) is enforced again in registry.test.ts against the zod schema directly.
import type { EventType } from "@cortex/shared";
import type { ChatReducerContext, EventHandler, ReducerEvent } from "./types.ts";
import { createReducerState } from "./types.ts";
import { flushDelta, flushReasoning } from "./flush.ts";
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
import { sessionInterrupted } from "./handlers/sessionInterrupted.ts";
import { processSpawned } from "./handlers/processSpawned.ts";
import { secretLeakBlocked } from "./handlers/secretLeakBlocked.ts";
import { approvalRequested, sessionStatusChanged, secretUsed } from "./handlers/noop.ts";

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
  "approval.decided": approvalDecided,
  "session.interrupted": sessionInterrupted,
  "process.spawned": processSpawned,
  "approval.requested": approvalRequested,
  "session.status_changed": sessionStatusChanged,
  "secret.leak_blocked": secretLeakBlocked,
  "secret.used": secretUsed,
} satisfies Record<EventType, EventHandler>;

export function reduceEvents(events: ReducerEvent[], ctx: ChatReducerContext) {
  const state = createReducerState();
  for (const event of events) {
    const handler = EVENT_HANDLERS[event.payload.type as EventType];
    handler?.(state, event, ctx);
  }
  const lastSeq = events[events.length - 1]?.seq ?? 0;
  flushDelta(state, lastSeq);
  flushReasoning(state, lastSeq);
  return { bubbles: state.out, filesRefreshKey: state.filesRefreshKey };
}
