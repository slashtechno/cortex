// The reducer's mutable scratch state, threaded through every handler in one pass over the
// event log. Handlers push finished bubbles onto `out` and stash in-progress streaming text in
// the `pending*` fields until a turn boundary (a new user.message, tool.call, or the terminal
// durable event) flushes it — see flushDelta/flushReasoning in index.ts.
import type { Bubble } from "../../components/MessageBubble.tsx";

export interface ChatReducerState {
  out: Bubble[];
  toolIndexByCallId: Map<string, number>;
  pendingDelta: string;
  pendingDeltaSeq: number | undefined;
  pendingReasoning: string;
  pendingReasoningSeq: number | undefined;
  // seq of the most recent user.message — every bubble after it belongs to that turn and
  // retries against it (see chat.tsx's retryFrom).
  currentTurnAnchorSeq: number | undefined;
  filesRefreshKey: number;
}

export function createReducerState(): ChatReducerState {
  return {
    out: [],
    toolIndexByCallId: new Map(),
    pendingDelta: "",
    pendingDeltaSeq: undefined,
    pendingReasoning: "",
    pendingReasoningSeq: undefined,
    currentTurnAnchorSeq: undefined,
    filesRefreshKey: 0,
  };
}

// Callbacks a handler needs to wire onto the bubbles it produces — supplied once by chat.tsx,
// not re-derived per event.
export interface ChatReducerContext {
  canEditOrRetry: boolean;
  editMessage: (seq: number, text: string) => void;
  retryFrom: (seq: number) => void;
}

// The raw shape useSessionEvents hands the reducer — payload is untyped there (see
// lib/useSessionEvents.ts's SessionEvent) because the SSE/snapshot wire format doesn't carry
// the zod schema; handlers narrow `payload.type` themselves the same way chat.tsx's old
// if/else chain did.
export interface ReducerEvent {
  seq: number;
  payload: { type: string; [key: string]: unknown };
}

export type EventHandler = (state: ChatReducerState, event: ReducerEvent, ctx: ChatReducerContext) => void;
