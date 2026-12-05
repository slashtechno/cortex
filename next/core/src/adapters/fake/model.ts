// A scripted model for tests: each call takes the next reply; a reply can wait on a gate to simulate a slow stream.
import type { ModelChunk, ModelProvider, StreamRequest } from "../../ports/model.ts";

export type FakeReply = { text: string; gate?: Promise<void> };

export function fakeModel(replies: FakeReply[]): ModelProvider & { requests: StreamRequest[] } {
  const requests: StreamRequest[] = [];
  return {
    requests,
    async list() {
      return [{ id: "fake" }];
    },
    async *stream(r): AsyncGenerator<ModelChunk> {
      requests.push(r);
      const reply = replies.shift() ?? { text: "ok" };
      const words = reply.text.split(/(?<= )/);
      yield { type: "text", delta: words[0] ?? "" };
      if (reply.gate) await Promise.race([reply.gate, new Promise((_, no) => r.signal.addEventListener("abort", () => no(new Error("Stopped")), { once: true }))]);
      for (const w of words.slice(1)) yield { type: "text", delta: w };
      yield { type: "done", toolCalls: [], usage: { input: 10, cached: 0, output: words.length }, stop: "stop" };
    },
  };
}
