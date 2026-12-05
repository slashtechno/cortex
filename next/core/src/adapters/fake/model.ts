// A scripted model for tests: each call takes the next reply; a reply can call tools, or wait on a gate to simulate a slow stream.
import type { ModelChunk, ModelProvider, StreamRequest } from "../../ports/model.ts";

export type FakeReply = { text: string; thinking?: string; calls?: { tool: string; args: Record<string, unknown> }[]; gate?: Promise<void> };

/** Replies in order, or chosen per request (for tasks that run side by side). */
export function fakeModel(replies: FakeReply[] | ((r: StreamRequest) => FakeReply)): ModelProvider & { requests: StreamRequest[] } {
  const requests: StreamRequest[] = [];
  return {
    requests,
    async list() {
      return [{ id: "fake" }];
    },
    async object() {
      return {};
    },
    async *stream(r): AsyncGenerator<ModelChunk> {
      requests.push(r);
      const reply = (typeof replies === "function" ? replies(r) : replies.shift()) ?? { text: "ok" };
      if (reply.thinking) yield { type: "thinking", delta: reply.thinking };
      const words = reply.text.split(/(?<= )/);
      if (words[0]) yield { type: "text", delta: words[0] };
      if (reply.gate) await Promise.race([reply.gate, new Promise((_, no) => r.signal.addEventListener("abort", () => no(new Error("Stopped")), { once: true }))]);
      for (const w of words.slice(1)) yield { type: "text", delta: w };
      const toolCalls = (reply.calls ?? []).map((c) => ({ callId: `call_${Bun.randomUUIDv7()}`, tool: c.tool, args: c.args }));
      yield { type: "done", toolCalls, usage: { input: 10, cached: 0, output: words.length }, stop: toolCalls.length ? "tool" : "stop" };
    },
  };
}
