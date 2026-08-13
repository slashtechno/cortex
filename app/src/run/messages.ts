import type { ModelMessage } from "ai";
import { getSnapshot } from "../db/events.ts";

// Reconstructs model-ready message history from the event log. Only
// consumes durable events (user.message, assistant.message, tool.call,
// tool.result) — assistant.delta events are transient streaming chunks for
// the live UI and are never replayed into model context (the corresponding
// assistant.message is the authoritative final text).
export function buildMessages(sessionId: string): ModelMessage[] {
  const events = getSnapshot(sessionId);
  const messages: ModelMessage[] = [];
  const toolNameByCallId = new Map<string, string>();

  for (const event of events) {
    const p = event.payload;
    switch (p.type) {
      case "user.message":
        messages.push({ role: "user", content: p.text });
        break;
      case "assistant.message":
        messages.push({ role: "assistant", content: p.text });
        break;
      case "tool.call":
        toolNameByCallId.set(p.callId, p.toolName);
        messages.push({
          role: "assistant",
          content: [
            { type: "tool-call", toolCallId: p.callId, toolName: p.toolName, input: p.args },
          ],
        });
        break;
      case "tool.result":
        messages.push({
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: p.callId,
              toolName: toolNameByCallId.get(p.callId) ?? "",
              output: { type: "json", value: p.result as any },
            },
          ],
        });
        break;
      default:
        break; // approval.*, session.*, process.*, error — not part of model context
    }
  }

  return messages;
}
