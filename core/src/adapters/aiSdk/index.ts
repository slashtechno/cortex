// OpenAI-compatible servers (OpenAI, OpenRouter, Groq, LM Studio, vLLM, llama.cpp and others) through the AI SDK.
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, Output, embedMany, extractJsonMiddleware, generateText, jsonSchema, streamText, tool, wrapLanguageModel, type ModelMessage } from "ai";
import type { ToolCall } from "@cortex/shared";
import { ServerError, TOO_LARGE, jsonSchemaOf, readAnswer, toolArgs, type ObjectRequest, type ChatMessage, type ModelChunk, type ModelProvider, type StreamRequest } from "../../ports/model.ts";
import { capabilitiesOf } from "./capabilities.ts";

export type AiSdkConfig = { url: string; apiKey?: string };

/** The system text as the SDK's `instructions`, which refuses a system message among `messages`, and the rest as messages. */
export function toModelMessages(messages: ChatMessage[]): { instructions?: string; messages: ModelMessage[] } {
  const system = messages.flatMap((m) => (m.role === "system" ? [m.text] : []));
  const rest = messages.flatMap((m) => (m.role === "system" ? [] : [toModelMessage(m)]));
  return { ...(system.length ? { instructions: system.join("\n\n") } : {}), messages: rest };
}

function toModelMessage(m: Exclude<ChatMessage, { role: "system" }>): ModelMessage {
  if (m.role === "user") {
    const images = (m.images ?? []).flatMap((i) => (i.data && i.mime ? [{ type: "file" as const, data: i.data, mediaType: i.mime }] : []));
    return { role: "user", content: images.length ? [{ type: "text", text: m.text }, ...images] : m.text };
  }
  if (m.role === "tool") return { role: "tool", content: [{ type: "tool-result", toolCallId: m.callId, toolName: m.tool, output: { type: "text", value: m.text } }] };
  return {
    role: "assistant",
    content: [
      ...(m.thinking ? [{ type: "reasoning" as const, text: m.thinking }] : []),
      ...(m.text ? [{ type: "text" as const, text: m.text }] : []),
      ...m.toolCalls.map((c) => ({ type: "tool-call" as const, toolCallId: c.callId, toolName: c.tool, input: c.args })),
    ],
  };
}

const failed = (e: unknown) => {
  const status = APICallError.isInstance(e) ? e.statusCode : undefined;
  const text = e instanceof Error ? e.message : String(e);
  return new ServerError(status === 413 ? `${TOO_LARGE} ${text}` : status ? `The server answered ${status}: ${text}` : text, status, { cause: e });
};

/** The server named the reasoning field in its refusal, before any reply. */
const refusesReasoning = (e: unknown) =>
  e instanceof ServerError && (e.status === 400 || e.status === 422) && APICallError.isInstance(e.cause) && !!e.cause.responseBody?.includes("reasoning_content");

// The SDK's own retry: a rate limit or a server error is tried again with backoff, before anything has streamed.
const RETRIES = 2;

export function aiSdk(config: AiSdkConfig): ModelProvider {
  const provider = createOpenAICompatible({ name: "provider", baseURL: config.url, includeUsage: true, supportsStructuredOutputs: true, ...(config.apiKey ? { apiKey: config.apiKey } : {}) });
  // DeepSeek requires a step's reasoning back and Groq refuses the field, so a server that names it in a refusal gets none for the rest of the run.
  let withoutReasoning = false;
  async function* once(r: StreamRequest): AsyncGenerator<ModelChunk> {
    const result = streamText({
      model: provider.chatModel(r.model),
      ...toModelMessages(r.messages),
      tools: Object.fromEntries(r.tools.map((t) => [t.name, tool({ description: t.description, inputSchema: jsonSchema(t.parameters) })])),
      abortSignal: r.signal,
      maxRetries: RETRIES,
      // Thrown below; the SDK would also print it.
      onError: () => {},
    });
    const toolCalls: ToolCall[] = [];
    try {
      for await (const p of result.stream) {
        if (p.type === "text-delta") yield { type: "text", delta: p.text };
        else if (p.type === "reasoning-delta") yield { type: "thinking", delta: p.text };
        else if (p.type === "tool-call") toolCalls.push({ callId: p.toolCallId, tool: p.toolName, args: toolArgs(p.input) });
        else if (p.type === "error") throw p.error;
        else if (p.type === "finish") {
          const u = p.totalUsage;
          const cached = u.inputTokenDetails?.cacheReadTokens ?? 0;
          yield {
            type: "done",
            toolCalls,
            usage: { input: (u.inputTokens ?? 0) - cached, cached, output: u.outputTokens ?? 0 },
            stop: toolCalls.length ? "tool" : p.finishReason === "length" ? "length" : "stop",
          };
          return;
        }
      }
    } catch (e) {
      if (r.signal.aborted) throw new Error("Stopped");
      throw failed(e);
    }
    throw new Error("The server ended the stream early");
  }

  return {
    async list(signal) {
      const res = await fetch(`${config.url}/models`, { headers: config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}, ...(signal ? { signal } : {}) });
      if (!res.ok) throw new Error(`${config.url}/models answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      const body = (await res.json()) as { data?: ({ id: string; context_length?: unknown } & Parameters<typeof capabilitiesOf>[0])[] };
      return (body.data ?? [])
        .map((m) => {
          const capabilities = capabilitiesOf(m);
          // OpenRouter's shape; plain OpenAI-compatible servers report no window.
          const length = typeof m.context_length === "number" && m.context_length > 0 ? m.context_length : undefined;
          return { id: m.id, ...(capabilities ? { capabilities } : {}), ...(length ? { contextLength: length } : {}) };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
    },

    async embed(r) {
      try {
        return (await embedMany({ model: provider.embeddingModel(r.model), values: r.input, abortSignal: r.signal, maxRetries: RETRIES })).embeddings;
      } catch (e) {
        throw failed(e);
      }
    },

    async object<T>(r: ObjectRequest<T>): Promise<T> {
      try {
        const out = await generateText({
          // Servers that ignore the schema often wrap the JSON in a code fence.
          model: wrapLanguageModel({ model: provider.chatModel(r.model), middleware: extractJsonMiddleware() }),
          output: Output.object({ schema: jsonSchema(jsonSchemaOf(r.schema)) }),
          prompt: r.prompt,
          ...(r.system ? { instructions: r.system } : {}),
          abortSignal: r.signal,
          maxRetries: RETRIES,
        });
        return readAnswer(r.schema, { args: out.output });
      } catch (e) {
        throw failed(e);
      }
    },

    async *stream(r): AsyncGenerator<ModelChunk> {
      if (!withoutReasoning) {
        try {
          return yield* once(r);
        } catch (e) {
          if (!refusesReasoning(e)) throw e;
          withoutReasoning = true;
        }
      }
      yield* once({ ...r, messages: r.messages.map((m) => (m.role === "assistant" ? { role: m.role, text: m.text, toolCalls: m.toolCalls } : m)) });
    },
  };
}
