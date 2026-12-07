// The model port: everything core knows about a model server.
import type { ProviderKind, ProviderOptions, ToolCall, ToolDef, Usage } from "@cortex/shared";

/** An image in the task's folder; `data` and `mime` are read in before a request is sent, and a part without them is never sent. */
export type ImagePart = { name: string; path: string; mime?: string; data?: Uint8Array };

export type ChatMessage =
  | { role: "system"; text: string }
  | { role: "user"; text: string; images?: ImagePart[] }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; callId: string; tool: string; text: string };

export type ModelChunk = { type: "text"; delta: string } | { type: "thinking"; delta: string } | { type: "done"; toolCalls: ToolCall[]; usage: Usage; stop: "stop" | "length" | "tool" };

export type StreamRequest = { model: string; messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal };

/** `capabilities` as the server reports them (Ollama: completion, tools, decision, embedding…); absent when it does not say. */
/** `ownWindow`: the window of a request that sends no num_ctx, as the reviewer's do; absent when the server's default decides it. */
export type ModelInfo = { id: string; contextLength?: number; ownWindow?: number; capabilities?: string[] };

/** One JSON value that matches `schema` (a JSON Schema object). */
export type ObjectRequest = { model: string; system?: string; prompt: string; schema: Record<string, unknown>; signal: AbortSignal };

export interface ModelProvider {
  list(signal?: AbortSignal): Promise<ModelInfo[]>;
  stream(r: StreamRequest): AsyncIterable<ModelChunk>;
  object(r: ObjectRequest): Promise<unknown>;
}

/** A provider row with its key opened, as an adapter needs it. */
export type ProviderConfig = { id: string; kind: ProviderKind; url: string; apiKey?: string; options: ProviderOptions };

export type ModelFactory = (p: ProviderConfig) => ModelProvider;
