import type { EventHandler } from "../types.ts";
import { flushPending } from "../flush.ts";

// Only a person-typed message ("user", the default) is editable and styled as the user's own
// words; heartbeat, scheduled and continuation messages render as system notices.
export const userMessage: EventHandler<"user.message"> = (state, event, ctx) => {
  flushPending(state, event.seq);
  state.currentTurnAnchorSeq = event.seq;
  const p = event.payload;
  const origin = p.source ?? "user";
  state.out.push({
    role: "user",
    text: p.text,
    attachments: p.attachments,
    seq: event.seq,
    editable: origin === "user" && ctx.canEditOrRetry,
    onEdit: origin === "user" ? ctx.editMessage : undefined,
    interrupted: p.interrupted,
    origin,
    lateBy: p.lateBy,
  });
};
