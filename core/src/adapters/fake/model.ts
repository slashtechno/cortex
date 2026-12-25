// A scripted model for tests: each call takes the next reply; a reply can call tools, or wait on a gate to simulate a slow stream.
import type { Usage } from "@cortex/shared";
import { ServerError, jsonSchemaOf, readAnswer, type EmbedRequest, type ModelChunk, type ModelInfo, type ModelProvider, type ObjectRequest, type StreamRequest } from "../../ports/model.ts";

const SENDABLE = new Set(["image/png", "image/jpeg"]);

/** `usage` overrides the reported tokens; `error` makes the request fail with that message, and `status` as that HTTP status; `dropped` fails it after the text; `cut` ends it at the output limit. */
export type FakeReply = {
  text: string;
  thinking?: string;
  calls?: { tool: string; args: Record<string, unknown> }[];
  gate?: Promise<void>;
  usage?: Partial<Usage>;
  error?: string;
  status?: number;
  cut?: boolean;
  dropped?: boolean;
};

/**
 * Replies in order, or chosen per request (for tasks that run side by side). `object` gives the answer tool's arguments for
 * structured calls, checked against the schema as an adapter does; `{ text }` answers without the tool instead.
 * `info` is what `list` reports; a request with an image part that was not read in fails, as a real server would.
 */
/** A structured call's reply that skips the answer tool. */
export class Text {
  constructor(readonly text: string) {}
}

const EMPTY: Record<string, unknown> = { string: "", boolean: false, number: 0, integer: 0, array: [] };
/** The default answer: each property's empty value (an enum's last), which callers read as "nothing". */
const blank = (r: ObjectRequest) =>
  Object.fromEntries(
    Object.entries((jsonSchemaOf(r.schema).properties ?? {}) as Record<string, { type?: string; enum?: unknown[] }>).map(([k, v]) => [k, v.enum?.at(-1) ?? EMPTY[v.type ?? ""] ?? null]),
  );

// Words hashed into a few buckets: texts that share words point the same way, which is all a test of ranking needs.
const BUCKETS = 64;
/** A bag of words as a vector, standing in for an embedding model. */
export function fakeEmbedding(text: string): number[] {
  const v = new Array<number>(BUCKETS).fill(0);
  for (const w of text.toLowerCase().match(/\p{L}{3,}/gu) ?? []) v[Number(BigInt(Bun.hash(w.slice(0, 5))) % BigInt(BUCKETS))]! += 1;
  return v;
}

export function fakeModel(
  replies: FakeReply[] | ((r: StreamRequest) => FakeReply),
  object: (r: ObjectRequest) => unknown = blank,
): ModelProvider & { requests: StreamRequest[]; objects: ObjectRequest[]; embeds: EmbedRequest[]; info: ModelInfo[]; embedError: string | null } {
  const requests: StreamRequest[] = [];
  const objects: ObjectRequest[] = [];
  const embeds: EmbedRequest[] = [];
  const fake = {
    requests,
    objects,
    embeds,
    info: [{ id: "fake" }] as ModelInfo[],
    /** When set, `embed` fails with it. */
    embedError: null as string | null,
    async list() {
      return fake.info;
    },
    async embed(r: EmbedRequest) {
      embeds.push(r);
      if (fake.embedError) throw new Error(fake.embedError);
      return r.input.map(fakeEmbedding);
    },
    async object<T>(r: ObjectRequest<T>): Promise<T> {
      objects.push(r as ObjectRequest);
      const a = await object(r);
      return readAnswer(r.schema, a instanceof Text ? { text: a.text } : { args: a });
    },
    async *stream(r: StreamRequest): AsyncGenerator<ModelChunk> {
      requests.push(r);
      for (const m of r.messages) for (const i of m.role === "user" ? (m.images ?? []) : []) if (!i.data?.length || !SENDABLE.has(i.mime ?? "")) throw new Error(`The image ${i.name} was not read in`);
      const reply = (typeof replies === "function" ? replies(r) : replies.shift()) ?? { text: "ok" };
      if (reply.error) throw new ServerError(reply.error, reply.status);
      if (reply.thinking) yield { type: "thinking", delta: reply.thinking };
      const words = reply.text.split(/(?<= )/);
      if (words[0]) yield { type: "text", delta: words[0] };
      if (reply.gate) await Promise.race([reply.gate, new Promise((_, no) => r.signal.addEventListener("abort", () => no(new Error("Stopped")), { once: true }))]);
      for (const w of words.slice(1)) yield { type: "text", delta: w };
      if (reply.dropped) throw new ServerError("The connection dropped", undefined);
      const toolCalls = (reply.calls ?? []).map((c) => ({ callId: `call_${Bun.randomUUIDv7()}`, tool: c.tool, args: c.args }));
      yield { type: "done", toolCalls, usage: { input: 10, cached: 0, output: words.length, ...reply.usage }, ...(reply.cut ? { cut: true } : {}) };
    },
  };
  return fake;
}
