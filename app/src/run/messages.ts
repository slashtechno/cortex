import type { ModelMessage } from "ai";
import { getSnapshot } from "../db/events.ts";
import { buildMessageContent } from "../attachments/attachments.ts";
import { supportsVision } from "../models/capabilities.ts";

// Reconstructs model-ready message history from the event log. Only
// consumes durable events (user.message, assistant.message, tool.call,
// tool.result) — assistant.delta events are transient streaming chunks for
// the live UI and are never replayed into model context (the corresponding
// assistant.message is the authoritative final text).
//
// modelId decides, on EVERY call, whether a user.message's attachments
// re-render as vision content blocks — unlike the old Python app (which
// froze that decision once at send time), switching from a vision model to
// a text-only one mid-conversation makes previously-sent images fall back
// to the "not shown" text note on the next turn, and switching back
// restores them. Deliberate: this only stores the workspace path per
// attachment (see shared/src/events.ts's AttachmentMeta), not base64 bytes,
// so there's no frozen copy to fall back to even if we wanted one.
export async function buildMessages(sessionId: string, modelId: string): Promise<ModelMessage[]> {
  const events = getSnapshot(sessionId);
  const messages: ModelMessage[] = [];
  const toolNameByCallId = new Map<string, string>();
  const vision = supportsVision(modelId);

  for (const event of events) {
    const p = event.payload;
    switch (p.type) {
      case "user.message": {
        const content = p.attachments?.length
          ? await buildMessageContent(p.text, p.attachments, vision)
          : p.text;
        messages.push({ role: "user", content } as ModelMessage);
        break;
      }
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
