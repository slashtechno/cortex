// Tool calls from the latest assistant step that have no result yet, with what the log says happened to each.
import type { EventData, TaskEvent, ToolCall } from "@cortex/shared";

export type OpenCall = {
  call: ToolCall;
  gated?: EventData["tool.gated"];
  started?: EventData["tool.started"];
  settled?: EventData["action.settled"];
};

/** Every call is closed before the next model step, so only the latest assistant message can hold open ones. */
export function openCalls(events: TaskEvent[]): OpenCall[] {
  const i = events.findLastIndex((e) => e.type === "message.assistant");
  const last = events[i];
  if (last?.type !== "message.assistant" || !last.data.toolCalls.length) return [];
  const after = events.slice(i + 1);
  // A staged call is closed by its verdict: the model already read that it waits for the user.
  const finished = new Set(after.flatMap((e) => (e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage") ? [e.data.callId] : [])));
  return last.data.toolCalls
    .filter((c) => !finished.has(c.callId))
    .map((call) => {
      const o: OpenCall = { call };
      for (const e of after) {
        if (e.type === "tool.gated" && e.data.callId === call.callId) o.gated = e.data;
        if (e.type === "tool.started" && e.data.callId === call.callId) o.started = e.data;
        if (e.type === "action.settled" && e.data.callId === call.callId) o.settled = e.data;
      }
      return o;
    });
}
