// compactSession and the over-budget auto-compact path, with a scripted model. The real-provider summary is in live/compact.test.ts.
import { expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { MOCK_MODEL, MOCK_PROVIDER, scriptedModel } from "../helpers/mockModel.ts";

const model = scriptedModel([{ text: "done" }], "Summary: the user's favorite color is teal.");
await mockSrcModule("models/registry.ts", () => ({ resolveModel: async () => ({ model, kind: "openai-compatible" }) }) as any);
// A small window, so the 400k-character message cannot fit.
await mockSrcModule(
  "models/discovery.ts",
  () => ({ getModelCapabilities: async () => ({ vision: null, contextLength: 20_000, reasoning: null, reasoningEffortOptions: [] }) }) as any
);
useConfigOverride("agent", { auto_continue: "never" });

const { getSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { compactSession } = await import("../../src/run/compact.ts");
const { buildMessages } = await import("../../src/run/messages.ts");
const { startRun } = await import("../../src/run/startRun.ts");

const newSession = (overrides = {}) => makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL, ...overrides });

test("compactSession summarizes history into a durable event, replayed by buildMessages", async () => {
  const s = newSession();
  appendEvent(s.id, { type: "user.message", text: "My favorite color is teal. Remember that." });
  appendEvent(s.id, { type: "assistant.message", text: "Got it." });

  const before = getSnapshot(s.id).length;
  const result = await compactSession(s.id, MOCK_PROVIDER, MOCK_MODEL);
  expect(result!.summary).toContain("teal");
  expect(result!.throughSeq).toBeGreaterThan(0);

  const events = getSnapshot(s.id);
  expect(events.length).toBe(before + 1);
  expect(events.at(-1)!.payload.type).toBe("history.compacted");

  const messages = await buildMessages(s.id, MOCK_PROVIDER, MOCK_MODEL);
  expect(messages[0]!.content).toContain(result!.summary);
  expect(messages.some((m) => m.content === "My favorite color is teal. Remember that.")).toBe(false);
});

test("compactSession returns null when nothing is new since the last compaction", async () => {
  const s = newSession();
  appendEvent(s.id, { type: "user.message", text: "hello" });
  appendEvent(s.id, { type: "assistant.message", text: "hi" });

  expect(await compactSession(s.id, MOCK_PROVIDER, MOCK_MODEL)).not.toBeNull();
  expect(await compactSession(s.id, MOCK_PROVIDER, MOCK_MODEL)).toBeNull();
});

test("compaction leaves the session status untouched", async () => {
  const s = newSession();
  appendEvent(s.id, { type: "user.message", text: "hello" });
  appendEvent(s.id, { type: "assistant.message", text: "hi" });

  await compactSession(s.id, MOCK_PROVIDER, MOCK_MODEL);
  expect(getSession(s.id)!.status).toBe("IDLE");
});

test("a scheduled run whose history no longer fits its budget auto-compacts and reaches FINISHED, not ERROR", async () => {
  const s = newSession({ trigger: "scheduled" });
  appendEvent(s.id, { type: "user.message", text: "a".repeat(400_000) });
  appendEvent(s.id, { type: "assistant.message", text: "ok" });
  appendEvent(s.id, { type: "user.message", text: "Reply with exactly: done" });

  await startRun(s.id, { tools: [] });

  expect(getSession(s.id)!.status).toBe("FINISHED");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "history.compacted")).toBe(true);
});
