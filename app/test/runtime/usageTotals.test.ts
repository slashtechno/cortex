// The chat's input total counts cached prompt tokens, whichever provider reported them.
import { expect, it } from "bun:test";
import type { ConversationView } from "@earendil-works/pi-durable";
import { deriveView } from "../../src/runtime/piDurable/view.ts";

it("adds cache reads and writes to the input tokens", () => {
  const models = { "p/m": { input: 5, output: 2, cacheRead: 10, cacheWrite: 3, cost: { total: 0 } }, "p/n": { input: 1, output: 1 } };
  const view = { entries: [], docs: { "pi.usage": { models } } } as unknown as ConversationView;
  expect(deriveView(view, { sessionId: "s" }).usage).toEqual({ inputTokens: 19, outputTokens: 3, costUsd: 0 });
});
