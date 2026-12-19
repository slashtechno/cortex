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

// Consecutive system messages become one, since many chat templates read only the first.
export function toOllamaMessages(messages: ChatMessage[]): Message[] {
  const out: Message[] = [];
  for (const m of messages) {
    const prev = out.at(-1);
    if (m.role === "system" && prev?.role === "system") prev.content += `\n\n${m.text}`;
    else if (m.role === "assistant")
      out.push({ role: "assistant", content: m.text, ...(m.toolCalls.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.tool, arguments: c.args } })) } : {}) });
    else if (m.role === "tool") out.push({ role: "tool", content: m.text, tool_name: m.tool } as Message);
    else if (m.role === "user") {
      const images = (m.images ?? []).flatMap((i) => (i.data ? [i.data] : []));
      out.push({ role: "user", content: m.text, ...(images.length ? { images } : {}) });
    } else out.push({ role: m.role, content: m.text });
  }
  return out;
}

const describe = (e: unknown) => {
  const status = (e as { status_code?: number }).status_code;
  const text = e instanceof Error ? e.message : String(e);
  return status === 413 ? `${TOO_LARGE} ${text}` : status ? `Ollama ${status}: ${text}` : text;
};

export function ollama(config: OllamaConfig): ModelProvider {
  const client = (signal?: AbortSignal) =>
    new Ollama({
      host: config.url,
      ...(config.apiKey ? { headers: { Authorization: `Bearer ${config.apiKey}` } } : {}),
      fetch: ((input: Parameters<typeof fetch>[0], init?: RequestInit) => fetch(input, signal ? { ...init, signal } : init)) as typeof fetch,
    });

  const loading = { ...(config.keepAlive ? { keep_alive: config.keepAlive } : {}) };

  // Whether a model takes tools, as /api/show says (yes when it does not say); a failed lookup is not kept, so the next call asks again.
  const shownTools = new Map<string, Promise<boolean>>();
  const takesTools = (model: string, signal: AbortSignal) => {
    let known = shownTools.get(model);
    if (!known) {
      known = client(signal)
        .show({ model })
        .then((s) => (s as { capabilities?: string[] }).capabilities?.includes("tools") ?? true);
      shownTools.set(model, known);
      known.catch(() => shownTools.delete(model));
    }
    return known.catch(() => true);
  };
  // A structured prompt past the window is refused, not cut (Ollama since October 2025; ollama-js does not type it yet).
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
            return { id: m.name, ...(shown?.capabilities ? { capabilities: shown.capabilities } : {}), ...(length ? { contextLength: length } : {}) };
          }),
        );
      } catch (e) {
        throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
      }
    },

    async loadedWindow(model, signal) {
      try {
        const loaded = (await client(signal).ps()).models.find((m) => m.name === model || m.model === model);
        return (loaded as { context_length?: number } | undefined)?.context_length || undefined;
      } catch (e) {
        throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
      }
    },

    async embed(r) {
      try {
        return (await client(r.signal).embed({ model: r.model, input: r.input, ...loading, ...options })).embeddings;
      } catch (e) {
        throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
      }
    },

    async object<T>(r: ObjectRequest<T>): Promise<T> {
      const schema = jsonSchemaOf(r.schema);
      // Both: cloud models ignore `format` and small local ones skip the tool; a model without tools refuses a request that offers one.
      const tools = await takesTools(r.model, r.signal);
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
          throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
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
          ...loading,
          ...options,
        });
      } catch (e) {
        throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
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
              stop: toolCalls.length ? "tool" : c.done_reason === "length" ? "length" : "stop",
            };
            return;
          }
        }
      } catch (e) {
        if (r.signal.aborted) throw new Error("Stopped");
        throw new ServerError(describe(e), (e as { status_code?: number }).status_code, { cause: e });
      }
      throw new Error("Ollama ended the stream early");
    },
  };
}
