// Pi transcript to Ollama chat messages and tools.
import { getCurrentSystemPrompt, getCurrentTools, type Message as PiMessage, type TranscriptContext } from "@earendil-works/pi-ai";
import type { ChatRequest, Message as OllamaMessage } from "ollama";

const textOf = (content: string | { type: string; text?: string }[]) =>
  typeof content === "string" ? content : content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");

export function toOllamaMessages(context: TranscriptContext): OllamaMessage[] {
  const system = getCurrentSystemPrompt(context.messages);
  const out: OllamaMessage[] = system ? [{ role: "system", content: system }] : [];
  for (const m of context.messages as PiMessage[]) {
    if (m.role === "user") {
      const images = typeof m.content === "string" ? [] : m.content.filter((c) => c.type === "image").map((c) => (c as { data: string }).data);
      out.push({ role: "user", content: textOf(m.content), ...(images.length ? { images } : {}) });
    } else if (m.role === "assistant") {
      const calls = m.content.filter((c) => c.type === "toolCall");
      const thinking = m.content.flatMap((c) => (c.type === "thinking" ? [c.thinking] : [])).join("");
      out.push({
        role: "assistant",
        content: m.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join(""),
        ...(thinking ? { thinking } : {}),
        ...(calls.length ? { tool_calls: calls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })) } : {}),
      });
    } else if (m.role === "toolResult") {
      const hasImage = m.content.some((c) => c.type === "image");
      out.push({ role: "tool", tool_name: m.toolName, content: textOf(m.content) + (hasImage ? "\n[image omitted]" : "") });
    }
  }
  return out;
}

export function toOllamaTools(context: TranscriptContext): ChatRequest["tools"] {
  const tools = getCurrentTools(context.messages);
  if (!tools.length) return undefined;
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters as never } }));
}
