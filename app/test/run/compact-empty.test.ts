// An empty summary from the model must not become a history.compacted event.
import { afterAll, expect, mock, test } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";

const realRegistry = await import("../../src/models/registry.ts");
// mock.restore() does not undo mock.module, so the real exports are re-registered afterwards.
const originalRegistry = { ...realRegistry };
const emptyModel = new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "text", text: "   " }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    },
    warnings: [],
  }),
});
mock.module("../../src/models/registry.ts", () => ({
  ...realRegistry,
  resolveModel: async () => ({ model: emptyModel, kind: "openai-compatible" }),
}));
afterAll(() => {
  mock.module("../../src/models/registry.ts", () => originalRegistry);
  mock.restore();
});

const { createSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { compactSession } = await import("../../src/run/compact.ts");

test("an empty summary throws and appends no history.compacted event", async () => {
  const s = createSession({ provider: "p", model: "m" });
  appendEvent(s.id, { type: "user.message", text: "hello" });
  appendEvent(s.id, { type: "assistant.message", text: "hi" });

  await expect(compactSession(s.id, "p", "m")).rejects.toThrow(/empty summary/);
  expect(getSnapshot(s.id).some((e) => e.payload.type === "history.compacted")).toBe(false);
});
