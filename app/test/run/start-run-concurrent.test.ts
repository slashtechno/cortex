// A second concurrent startRun for the same session is refused, so two replies never interleave.
import { expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { MOCK_MODEL, MOCK_PROVIDER, scriptedModel } from "../helpers/mockModel.ts";

await mockSrcModule(
  "models/registry.ts",
  () => ({ resolveModel: async () => ({ model: scriptedModel([{ text: "loop works" }]), kind: "openai-compatible" }) }) as any
);
useConfigOverride("agent", { auto_continue: "never" });

const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { startRun } = await import("../../src/run/startRun.ts");

test("startRun refuses a second concurrent call for the same session", async () => {
  const s = makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL });
  appendEvent(s.id, { type: "user.message", text: "Reply with exactly: loop works" });

  // Both calls start in the same tick, before the first can unregister.
  const results = await Promise.allSettled([startRun(s.id, { tools: [] }), startRun(s.id, { tools: [] })]);

  const rejected = results.filter((r) => r.status === "rejected");
  expect(rejected).toHaveLength(1);
  expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/already active/);
  expect(getSnapshot(s.id).filter((e) => e.payload.type === "assistant.message")).toHaveLength(1);
});
