// streamTurn's idle timeout: slow-but-steady output must finish, a silent stream must time out.
import { expect, test } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";

const { createSession } = await import("../../src/db/sessions.ts");
const { streamTurn } = await import("../../src/run/turn.ts");
const { ModelTimeoutError } = await import("../../src/run/retryClassify.ts");

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

// Emits `count` text chunks `gapMs` apart, then finishes; with stallAfter set, goes silent after that many.
function slowModel(count: number, gapMs: number, stallAfter?: number) {
  return new MockLanguageModelV4({
    doStream: async (options) => ({
      stream: new ReadableStream({
        async start(controller) {
          // Like a real fetch body, the stream errors when the call is aborted.
          options.abortSignal?.addEventListener("abort", () => {
            try {
              controller.error(new DOMException("aborted", "AbortError"));
            } catch {}
          });
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t" });
          for (let i = 0; i < count; i++) {
            if (stallAfter !== undefined && i >= stallAfter) return;
            await Bun.sleep(gapMs);
            try {
              controller.enqueue({ type: "text-delta", id: "t", delta: `w${i} ` });
            } catch {
              return;
            }
          }
          controller.enqueue({ type: "text-end", id: "t" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage });
          controller.close();
        },
      }),
    }),
  });
}

function params(sessionId: string, model: MockLanguageModelV4, idleTimeoutMs: number, signal = new AbortController().signal) {
  return {
    sessionId,
    model,
    system: "",
    messages: [{ role: "user" as const, content: "hi" }],
    aiSdkTools: {},
    toolsByName: new Map(),
    signal,
    maxRetries: 0,
    idleTimeoutMs,
  };
}

test("output that keeps arriving past the idle timeout in total is not aborted", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  // 8 chunks x 60ms = ~480ms total against a 250ms idle limit.
  const turn = await streamTurn(params(s.id, slowModel(8, 60), 250));
  expect(turn?.text).toBe("w0 w1 w2 w3 w4 w5 w6 w7 ");
  expect(turn?.finishReason).toBe("stop");
});

test("a stream that goes silent raises ModelTimeoutError", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  await expect(streamTurn(params(s.id, slowModel(8, 20, 2), 200))).rejects.toBeInstanceOf(ModelTimeoutError);
});

test("a user stop returns null rather than a timeout", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const turn = await streamTurn(params(s.id, slowModel(8, 60, 3), 5_000, controller.signal)).catch(() => null);
  expect(turn).toBeNull();
});
