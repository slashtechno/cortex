// The model port: everything core knows about a model server.
import { z } from "zod";
import type { ProviderKind, ProviderOptions, ToolCall, ToolDef, Usage } from "@cortex/shared";

/** An image in the task's folder; `data` and `mime` are read in before a request is sent, and a part without them is never sent. */
export type ImagePart = { name: string; path: string; mime?: string; data?: Uint8Array };

export type ChatMessage =
  | { role: "system"; text: string }
  | { role: "user"; text: string; images?: ImagePart[] }
  /** `thinking` goes back with every step: without it a model repeats checks it has made, and DeepSeek requires it beside tools. */
  | { role: "assistant"; text: string; thinking?: string; toolCalls: ToolCall[] }
  | { role: "tool"; callId: string; tool: string; text: string };

export type ModelChunk = { type: "text"; delta: string } | { type: "thinking"; delta: string } | { type: "done"; toolCalls: ToolCall[]; usage: Usage; stop: "stop" | "length" | "tool" };

/** The time now, as every request ends: the one place a model learns it. */
export const clockLine = (clock: string) => `[clock] The user's clock now: ${clock}.`;

/**
 * A request's messages with the clock line at the end of the last one, a user input or a tool result: as a message of its own, small models answer the clock instead of the task.
 * Never `system`, which adapters fold into the cached prefix.
 */
export function withClock(messages: ChatMessage[], clock: string): ChatMessage[] {
  const last = messages.at(-1);
  if (last?.role !== "user" && last?.role !== "tool") return [...messages, { role: "user", text: clockLine(clock) }];
  return [...messages.slice(0, -1), { ...last, text: `${last.text}\n\n${clockLine(clock)}` }];
}

export type StreamRequest = { model: string; messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal };

/** `capabilities` as the server reports them (Ollama: completion, tools, decision, embedding…); absent when it does not say. */
export type ModelInfo = { id: string; contextLength?: number; capabilities?: string[] };

/** One value of `schema`'s type; adapters send its JSON Schema and return the answer checked against it. */
export type ObjectRequest<T = unknown> = { model: string; system?: string; prompt: string; schema: z.ZodType<T>; signal: AbortSignal };

/** The JSON Schema a server is sent for a zod schema. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** The tool `object` offers beside a JSON format, which some servers ignore; its arguments are the answer. */
export const ANSWER_TOOL = { name: "answer", description: "Give the answer." };

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

/** A structured answer checked against its schema: the answer tool's arguments, else the reply text as JSON (a ```json fence allowed). Anything else throws, so callers fail closed. */
export function readAnswer<T>(schema: z.ZodType<T>, reply: { args?: unknown; text?: string }): T {
  let value = reply.args;
  if (value === undefined) {
    const text = (reply.text ?? "").trim().replace(FENCE, "$1");
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(text ? "the model answered in prose, not JSON" : "the model gave no answer");
    }
  }
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(`the answer does not fit its schema: ${r.error.issues[0]?.message ?? "invalid"}`);
  return r.data;
}

/** A streamed tool call's arguments: an object as given, or JSON text of one; anything else is passed on so the loop's check tells the model. */
export function toolArgs(input: unknown): Record<string, unknown> {
  if (typeof input === "string") {
    try {
      return toolArgs(JSON.parse(input.trim() || "{}"));
    } catch {
      return input as unknown as Record<string, unknown>;
    }
  }
  return (input ?? {}) as Record<string, unknown>;
}

/** Texts to embed, each already cut to the model's window. */
export type EmbedRequest = { model: string; input: string[]; signal: AbortSignal };

export interface ModelProvider {
  list(signal?: AbortSignal): Promise<ModelInfo[]>;
  /** One vector per input, in order. */
  embed(r: EmbedRequest): Promise<number[][]>;
  stream(r: StreamRequest): AsyncIterable<ModelChunk>;
  object<T>(r: ObjectRequest<T>): Promise<T>;
  /** The window a loaded model was loaded with; undefined when it is not loaded. Only servers that load models on demand. */
  loadedWindow?(model: string, signal: AbortSignal): Promise<number | undefined>;
}

/** A provider row with its key opened, as an adapter needs it. */
export type ProviderConfig = { id: string; kind: ProviderKind; url: string; apiKey?: string; options: ProviderOptions };

export type ModelFactory = (p: ProviderConfig) => ModelProvider;

/** A server's 413: the request's bytes, not its tokens, are past what it accepts. The server's own text follows it. */
export const TOO_LARGE = "The model server refused the request as too large (HTTP 413).";
/** A model server's error, with its HTTP status when it answered with one. */
export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
export const isTooLarge = (e: unknown) => e instanceof ServerError && e.status === 413;
