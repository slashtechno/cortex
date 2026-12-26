// What a call left for the user does, in one line.
import { count, type ConnectionSummary, type ToolItem } from "@cortex/shared";
import { askOf } from "./asks.ts";
import { toolSubject } from "./format.ts";
import { messageChange, nameOf, type MessageNames } from "./messages.ts";

/** The call's ask and its subject. `whole`: the line says everything the call does, so its arguments need not show. */
export function waitingLine(t: ToolItem, names: MessageNames, connections?: ConnectionSummary[]): { action: string; subject: string; whole: boolean } {
  const action = askOf(t, connections).title;
  const m = messageChange(t, connections);
  if (!m) return { action, subject: toolSubject(t), whole: false };
  const one = m.ids.length === 1;
  return { action, subject: one ? nameOf(m.slug, m.ids[0]!, names) : count(m.ids.length, "message"), whole: one && m.whole };
}
