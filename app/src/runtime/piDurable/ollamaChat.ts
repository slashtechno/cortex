// Ollama's native /api/chat as a pi-ai API, so Cortex is not tied to the OpenAI-compatible /v1 surface.
import { randomUUID } from "node:crypto";
import {
  createAssistantMessageEventStream,
  type AssistantMessageEventStream,
  collapseSystemMessages,
  getCurrentSystemPrompt,
  getCurrentTools,
  type Api,
  type AssistantMessage,
  type JsonObject,
  type Message as PiMessage,
  type Model,
  type ProviderStreams,
  type SimpleStreamOptions,
  type StopReason,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { retryProviderRequest } from "@earendil-works/pi-ai/utils/provider-retry";
import { NO_KEY } from "../../models/resolveApiKey.ts";
import { Ollama, type ChatRequest, type Message as OllamaMessage } from "ollama";

export const OLLAMA_CHAT_API = "ollama-chat";

export interface OllamaChatConfig {
  /** Sent as num_ctx so the server loads the model at the window Cortex budgets for. Omit to leave it to the server. */
  numCtx?: number;
}

const textOf = (content: string | { type: string; text?: string }[]) =>
  typeof content === "string" ? content : content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");

function toOllamaMessages(context: TranscriptContext): OllamaMessage[] {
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

function toOllamaTools(context: TranscriptContext): ChatRequest["tools"] {
  const tools = getCurrentTools(context.messages);
  if (!tools.length) return undefined;
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters as never } }));
}

const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

// Ollama's own message, plus the status when it is an HTTP error, so a missing model reads as one.
const errorText = (e: unknown) => {
  const status = (e as { status_code?: number }).status_code;
  const raw = e instanceof Error ? e.message : String(e);
  // Worded so Pi Durable's retry classifier treats a dropped connection as transient.
  const msg = /did not receive done/i.test(raw) ? "Ollama stream ended before a terminal response event" : raw;
  return status ? `Ollama ${status}: ${msg}` : msg;
};

const mapStop = (reason: string | undefined, hasToolCall: boolean): StopReason => (hasToolCall ? "toolUse" : reason === "length" ? "length" : "stop");

// Omitted unless the run asks: a model that cannot think is never sent the field, and a named level goes through only where the model lists it.
function thinkFor(model: Model<Api>, reasoning: SimpleStreamOptions["reasoning"]): ChatRequest["think"] {
  if (!model.reasoning || !reasoning) return undefined;
  if (reasoning === ("off" as string)) return false;
  const named = model.thinkingLevelMap?.[reasoning];
  return named === "low" || named === "medium" || named === "high" ? named : true;
}

// pi-ai's retry helper reads `status` and `headers` off the error; ollama-js carries the status as `status_code`.
const asProviderError = (e: unknown) => {
  const status = (e as { status_code?: number }).status_code;
  return status === undefined || !(e instanceof Error) ? e : Object.assign(e, { status, headers: undefined });
};

/** pi-ai streams for Ollama's native chat API. */
export function ollamaChatApi(config: OllamaChatConfig = {}): ProviderStreams {
  const run = (model: Model<Api>, context: TranscriptContext, options: SimpleStreamOptions | undefined): AssistantMessageEventStream => {
    const stream = createAssistantMessageEventStream();
    (async () => {
      const output: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: emptyUsage(),
        stopReason: "pending",
        timestamp: Date.now(),
      };
      try {
        const collapsed = collapseSystemMessages(context);
        const think = thinkFor(model, options?.reasoning);
        const request: ChatRequest & { stream: true } = {
          model: model.id,
          messages: toOllamaMessages(collapsed),
          tools: toOllamaTools(collapsed),
          stream: true,
          ...(think !== undefined ? { think } : {}),
          options: {
            ...(config.numCtx ? { num_ctx: config.numCtx } : {}),
            ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
            ...(options?.maxTokens ? { num_predict: options.maxTokens } : {}),
          } as never,
        };
        // Stop must also cut a request still waiting on a cold model load, before any chunk exists.
        const baseFetch = (options?.fetch as typeof fetch | undefined) ?? fetch;
        const withStop = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
          baseFetch(input, options?.signal ? { ...init, signal: init?.signal ? AbortSignal.any([init.signal, options.signal]) : options.signal } : init)) as typeof fetch;
        const client = new Ollama({
          host: model.baseUrl.replace(/\/api\/?$/, ""),
          fetch: withStop,
          ...(options?.apiKey && options.apiKey !== NO_KEY ? { headers: { Authorization: `Bearer ${options.apiKey}` } } : {}),
        });
        if (options?.signal?.aborted) throw new Error("Request was aborted");
        const chunks = await retryProviderRequest(() => client.chat(request).catch((e) => Promise.reject(asProviderError(e))), {
          maxRetries: options?.maxRetries,
          maxRetryDelayMs: options?.maxRetryDelayMs,
          signal: options?.signal,
        });
        options?.signal?.addEventListener("abort", () => chunks.abort(), { once: true });
        stream.push({ type: "start", partial: output });

        let open: { kind: "text" | "thinking"; index: number } | null = null;
        const close = () => {
          if (!open) return;
          const block = output.content[open.index]!;
          if (block.type === "text") stream.push({ type: "text_end", contentIndex: open.index, content: block.text, partial: output });
          else if (block.type === "thinking") stream.push({ type: "thinking_end", contentIndex: open.index, content: block.thinking, partial: output });
          open = null;
        };
        const append = (kind: "text" | "thinking", delta: string) => {
          if (open?.kind !== kind) {
            close();
            output.content.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
            open = { kind, index: output.content.length - 1 };
            stream.push({ type: `${kind}_start`, contentIndex: open.index, partial: output });
          }
          const block = output.content[open.index]!;
          if (block.type === "text") block.text += delta;
          else if (block.type === "thinking") block.thinking += delta;
          stream.push({ type: `${kind}_delta`, contentIndex: open.index, delta, partial: output });
        };

        let doneReason: string | undefined;
        let finished = false;
        for await (const chunk of chunks) {
          if (chunk.message?.thinking) append("thinking", chunk.message.thinking);
          if (chunk.message?.content) append("text", chunk.message.content);
          for (const call of chunk.message?.tool_calls ?? []) {
            close();
            // Newer Ollama sends an id; older versions send none, so one is made and kept in the stored transcript.
            const toolCall = { type: "toolCall" as const, id: (call as { id?: string }).id ?? `call_${randomUUID().slice(0, 12)}`, name: call.function.name, arguments: (call.function.arguments ?? {}) as JsonObject };
            output.content.push(toolCall);
            const contentIndex = output.content.length - 1;
            stream.push({ type: "toolcall_start", contentIndex, partial: output });
            stream.push({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(toolCall.arguments), partial: output });
            stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: output });
          }
          if (chunk.done) {
            finished = true;
            doneReason = chunk.done_reason;
            // Ollama's prompt count includes the cached tokens; pi counts them separately.
            const prompt = chunk.prompt_eval_count ?? 0;
            const cached = Math.min((chunk as { prompt_eval_cached_count?: number }).prompt_eval_cached_count ?? 0, prompt);
            output.usage.input = prompt - cached;
            output.usage.cacheRead = cached;
            output.usage.output = chunk.eval_count ?? 0;
            output.usage.totalTokens = prompt + output.usage.output;
          }
        }
        close();
        if (options?.signal?.aborted) throw new Error("Request was aborted");
        if (!finished) throw new Error("Ollama stream ended before a terminal response event");
        output.stopReason = mapStop(doneReason, output.content.some((c) => c.type === "toolCall"));
        output.rawStopReason = doneReason;
        stream.push({ type: "done", reason: output.stopReason as "stop" | "length" | "toolUse", message: output });
        stream.end();
      } catch (e) {
        output.stopReason = options?.signal?.aborted ? "aborted" : "error";
        output.errorMessage = errorText(e);
        stream.push({ type: "error", reason: output.stopReason, error: output });
        stream.end();
      }
    })();
    return stream;
  };
  return { stream: run, streamSimple: run };
}
