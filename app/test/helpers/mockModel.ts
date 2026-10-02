// Scripted AI SDK language models for driving runLoop without a live provider.
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { ToolDef } from "../../src/run/toolDef.ts";

const { setStatus } = await import("../../src/db/sessions.ts");
const { runLoop } = await import("../../src/run/loop.ts");
const { checkPermission } = await import("../../src/permissions/tiers.ts");

// A provider with no config entry, so context-window lookup stays offline.
export const MOCK_PROVIDER = "mock-provider";
export const MOCK_MODEL = "mock-model";

export type ScriptedTurn = { text: string } | { calls: { name: string; input: unknown }[] };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

// Plays one turn per doStream() call, then ends with a plain stop. A model that repeated its last
// tool call forever would hang the loop when the call is allowed.
// doGenerate() (used for compaction summaries) returns `summary`.
export function scriptedModel(turns: ScriptedTurn[], summary = "summary of the conversation") {
  let next = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: summary }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
    doStream: async () => {
      const turn = turns[next++];
      const chunks: any[] = [{ type: "stream-start", warnings: [] }];
      if (turn && "calls" in turn) {
        turn.calls.forEach((c, i) =>
          chunks.push({ type: "tool-call", toolCallId: `call-${next}-${i}`, toolName: c.name, input: JSON.stringify(c.input) })
        );
      } else {
        const text = turn?.text ?? "done";
        chunks.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" });
      }
      chunks.push({
        type: "finish",
        finishReason: { unified: turn && "calls" in turn ? "tool-calls" : "stop", raw: undefined },
        usage,
      });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

export const mockToolCallModel = (toolName: string, input: unknown) =>
  scriptedModel([{ calls: [{ name: toolName, input }] }]);

// Emits text slowly until the abort signal fires, for stop tests.
export function stallingModel() {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t" });
          const timer = setInterval(() => controller.enqueue({ type: "text-delta", id: "t", delta: "word " }), 20);
          abortSignal?.addEventListener("abort", () => {
            clearInterval(timer);
            controller.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return { stream };
    },
  });
}

export async function runWithMockModel(
  sessionId: string,
  model: MockLanguageModelV4,
  tools: ToolDef[],
  opts: { signal?: AbortSignal; trigger?: "chat" | "scheduled" | "heartbeat"; permission?: typeof checkPermission } = {}
) {
  setStatus(sessionId, "RUNNING");
  await runLoop(sessionId, {
    model,
    providerKind: "openai-compatible",
    providerId: MOCK_PROVIDER,
    modelId: MOCK_MODEL,
    tools,
    signal: opts.signal ?? new AbortController().signal,
    checkPermission: opts.permission ?? checkPermission,
    trigger: opts.trigger ?? "chat",
  });
}

export const runWithMockToolCall = (sessionId: string, toolName: string, input: unknown, tools: ToolDef[]) =>
  runWithMockModel(sessionId, mockToolCallModel(toolName, input), tools);
