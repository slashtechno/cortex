// Ollama's native /api/chat and /api/embed behind the model port.
import { Ollama, type AbortableAsyncIterator, type ChatResponse, type Message, type Tool } from "ollama";
import type { ToolCall } from "@cortex/shared";
import {
  ANSWER_TOOL,
  ServerError,
  TOO_LARGE,
  jsonSchemaOf,
  readAnswer,
  toolArgs,
  type ChatMessage,
  type ModelChunk,
  type ModelProvider,
  type ObjectRequest,
  type StreamRequest,
} from "../../ports/model.ts";

/** `numCtx` and `keepAlive` only for a server the user runs; Ollama Cloud manages loading itself and gets neither. */
export type OllamaConfig = {
  url: string;
  apiKey?: string;
  /** Always sent when set: a different num_ctx between requests reloads the model. Unset, the server's own setting applies. */
  numCtx?: number;
  /** Always sent when set, so the model stays loaded between turns. */
  keepAlive?: string;
};

export function toOllamaMessages(messages: ChatMessage[]): Message[] {
  const out: Message[] = [];
  for (const m of messages) {
    if (m.role === "assistant")
      out.push({
        role: "assistant",
        content: m.text,
        ...(m.thinking ? { thinking: m.thinking } : {}),
        ...(m.toolCalls.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.tool, arguments: c.args } })) } : {}),
      });
    else if (m.role === "tool") out.push({ role: "tool", content: m.text, tool_name: m.tool } as Message);
    else if (m.role === "user") {
      const images = (m.images ?? []).flatMap((i) => (i.data ? [i.data] : []));
      out.push({ role: "user", content: m.text, ...(images.length ? { images } : {}) });
    } else out.push({ role: m.role, content: m.text });
  }
  return out;
}

const failed = (e: unknown) => {
  const status = (e as { status_code?: number }).status_code;
  const text = e instanceof Error ? e.message : String(e);
  return new ServerError(status === 413 ? `${TOO_LARGE} ${text}` : status ? `Ollama ${status}: ${text}` : text, status, { cause: e });
};

export function ollama(config: OllamaConfig): ModelProvider {
  const client = (signal?: AbortSignal) =>
    new Ollama({
      host: config.url,
      ...(config.apiKey ? { headers: { Authorization: `Bearer ${config.apiKey}` } } : {}),
      fetch: ((input: Parameters<typeof fetch>[0], init?: RequestInit) => fetch(input, signal ? { ...init, signal } : init)) as typeof fetch,
    });

  // Ollama reads text as a duration with a unit, so -1 only works as a number.
  const loading = { ...(config.keepAlive ? { keep_alive: config.keepAlive === "-1" ? -1 : config.keepAlive } : {}) };

  // A prompt past the window is refused, not cut (Ollama since October 2025; ollama-js does not type it yet).
  const whole = { truncate: false };
  const options = config.numCtx ? { options: { num_ctx: config.numCtx } } : {};

  return {
    async list(signal) {
      try {
        const c = client(signal);
        const r = await c.list();
        return await Promise.all(
          r.models.map(async (m) => {
            const shown = await c.show({ model: m.name }).then(
              (s) => s as unknown as { capabilities?: string[]; model_info?: Record<string, unknown> },
              () => undefined,
            );
            // The trained window is reported per architecture, as "<arch>.context_length".
            const length = Object.entries(shown?.model_info ?? {}).find(([k, v]) => k.endsWith(".context_length") && typeof v === "number")?.[1] as number | undefined;
            // The list names them too, so one failed lookup never hides that a model can view images.
            const capabilities = shown?.capabilities ?? (m as { capabilities?: string[] }).capabilities;
            return { id: m.name, ...(capabilities ? { capabilities } : {}), ...(length ? { contextLength: length } : {}) };
          }),
        );
      } catch (e) {
        throw failed(e);
      }
    },

    async loadedWindow(model, signal) {
      try {
        const loaded = (await client(signal).ps()).models.find((m) => m.name === model || m.model === model);
        return (loaded as { context_length?: number } | undefined)?.context_length || undefined;
      } catch (e) {
        throw failed(e);
      }
    },

    async embed(r) {
      try {
        return (await client(r.signal).embed({ model: r.model, input: r.input, ...loading, ...options })).embeddings;
      } catch (e) {
        throw failed(e);
      }
    },

    async object<T>(r: ObjectRequest<T>): Promise<T> {
      const schema = jsonSchemaOf(r.schema);
      // Both: cloud models ignore `format` and small local ones skip the tool; a model without tools refuses a request that offers one.
      const tools = await client(r.signal)
        .show({ model: r.model })
        .then(
          (s) => (s as { capabilities?: string[] }).capabilities?.includes("tools") ?? true,
          () => true,
        );
      const chat = async (messages: Message[]) => {
        try {
          const res = await client(r.signal).chat({
            model: r.model,
            messages,
            format: schema,
            ...(tools ? { tools: [{ type: "function", function: { ...ANSWER_TOOL, parameters: schema as Tool["function"]["parameters"] } }] } : {}),
            stream: false,
            think: false,
            ...whole,
            ...loading,
            ...options,
          });
          return res.message;
        } catch (e) {
          throw failed(e);
        }
      };
      const callOf = (m: Message) => m.tool_calls?.find((c) => c.function.name === ANSWER_TOOL.name);
      const read = (m: Message) => {
        const call = callOf(m);
        return readAnswer(r.schema, call ? { args: call.function.arguments } : { text: m.content });
      };
      const messages: Message[] = [...(r.system ? [{ role: "system", content: r.system }] : []), { role: "user", content: r.prompt }];
      const first = await chat(messages);
      try {
        return read(first);
      } catch (e) {
        // One repair, telling the model why its answer could not be used: no tool_choice forces the tool, and a hosted server ignores `format`.
        const error = e instanceof Error ? e.message : String(e);
        const repair: Message[] = callOf(first)
          ? [{ role: "assistant", content: first.content, tool_calls: first.tool_calls }, { role: "tool", tool_name: ANSWER_TOOL.name, content: error } as Message]
          : [
              { role: "assistant", content: first.content },
              { role: "user", content: `That reply could not be used: ${error}. ${tools ? `Answer by calling the ${ANSWER_TOOL.name} tool.` : "Reply with JSON only."}` },
            ];
        return read(await chat([...messages, ...repair]));
      }
    },

    async *stream(r: StreamRequest): AsyncGenerator<ModelChunk> {
      let chunks: AbortableAsyncIterator<ChatResponse>;
      try {
        chunks = await client(r.signal).chat({
          model: r.model,
          messages: toOllamaMessages(r.messages),
          tools: r.tools.map((t): Tool => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters as Tool["function"]["parameters"] } })),
          stream: true,
          ...whole,
          ...loading,
          ...options,
        });
      } catch (e) {
        throw failed(e);
      }
      r.signal.addEventListener("abort", () => chunks.abort(), { once: true });
      const toolCalls: ToolCall[] = [];
      try {
        for await (const c of chunks) {
          if (c.message?.thinking) yield { type: "thinking", delta: c.message.thinking };
          if (c.message?.content) yield { type: "text", delta: c.message.content };
          for (const t of c.message?.tool_calls ?? [])
            toolCalls.push({ callId: (t as { id?: string }).id ?? `call_${Bun.randomUUIDv7()}`, tool: t.function.name, args: toolArgs(t.function.arguments) });
          if (c.done) {
            const prompt = c.prompt_eval_count ?? 0;
            const cached = Math.min((c as { prompt_eval_cached_count?: number }).prompt_eval_cached_count ?? 0, prompt);
            yield {
              type: "done",
              toolCalls,
              usage: { input: prompt - cached, cached, output: c.eval_count ?? 0 },
              cut: c.done_reason === "length",
            };
            return;
          }
        }
      } catch (e) {
        if (r.signal.aborted) throw new Error("Stopped");
        throw failed(e);
      }
      throw new ServerError("Ollama ended the stream early", undefined);
    },
  };
}
