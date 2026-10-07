import type { EventPayload, EventType } from "@cortex/shared";
import type { Bubble } from "./bubbles.ts";

// Mutable scratch state threaded through every handler in one pass over the event log.
// Streaming text waits in the `pending*` fields until a turn boundary flushes it (see flush.ts).
export interface ChatReducerState {
  out: Bubble[];
  toolIndexByCallId: Map<string, number>;
  egressIndexByHost: Map<string, number>;
  pendingDelta: string;
  pendingDeltaSeq: number | undefined;
  pendingReasoning: string;
  pendingReasoningSeq: number | undefined;
  // seq of the most recent user.message; later bubbles belong to that turn and retry against it.
  currentTurnAnchorSeq: number | undefined;
  filesRefreshKey: number;
}

export function createReducerState(): ChatReducerState {
  return {
    out: [],
    toolIndexByCallId: new Map(),
    egressIndexByHost: new Map(),
    pendingDelta: "",
    pendingDeltaSeq: undefined,
    pendingReasoning: "",
    pendingReasoningSeq: undefined,
    currentTurnAnchorSeq: undefined,
    filesRefreshKey: 0,
  };
}

export interface ChatReducerContext {
  canEditOrRetry: boolean;
  editMessage: (seq: number, text: string) => void;
  retryFrom: (seq: number) => void;
}

export interface ReducerEvent<T extends EventType = EventType> {
  seq: number;
  payload: Extract<EventPayload, { type: T }>;
}

export type EventHandler<T extends EventType = EventType> = (
  state: ChatReducerState,
  event: ReducerEvent<T>,
  ctx: ChatReducerContext
) => void;

export type EventHandlers = { [T in EventType]: EventHandler<T> };
