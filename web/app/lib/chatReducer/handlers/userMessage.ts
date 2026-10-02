import type { EventHandler } from "../types.ts";
import { flushDelta, flushReasoning } from "../flush.ts";
import type { BubbleAttachment } from "../../../components/MessageBubble.tsx";

// `source` distinguishes who/what authored this message — absent (or "user") means a person
// typed it, "heartbeat" means scheduler/heartbeat.ts's synthetic nudge, "scheduled" means a
// routine's own goal text firing on its cron. Only "user" gets the edit pencil and reads as
// the user's own words; the others render as a system-styled notice (see MessageBubble.tsx's
// `origin` prop) — this is the fix for "heartbeat wakeups drawn as your own words."
export const userMessage: EventHandler = (state, event, ctx) => {
  flushDelta(state, event.seq);
  flushReasoning(state, event.seq);
  state.currentTurnAnchorSeq = event.seq;
  const p = event.payload;
  const origin =
    p.source === "heartbeat" || p.source === "scheduled" || p.source === "continuation" ? p.source : "user";
  state.out.push({
    role: "user",
    text: p.text as string,
    attachments: p.attachments as BubbleAttachment[] | undefined,
    seq: event.seq,
    editable: origin === "user" && ctx.canEditOrRetry,
    onEdit: origin === "user" ? ctx.editMessage : undefined,
    interrupted: p.interrupted as boolean | undefined,
    origin,
    lateBy: p.lateBy as string | undefined,
  });
};
