// A run that keeps calling tools without new human input stops with an error instead of looping unbounded.
import { expect, test } from "bun:test";
import { z } from "zod";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession } from "../helpers/fixtures.ts";
import { MOCK_MODEL, MOCK_PROVIDER, runWithMockModel, scriptedModel } from "../helpers/mockModel.ts";

const { getSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot, latestHumanInputSeq } = await import("../../src/db/events.ts");

useConfigOverride("agent", { auto_continue: "never" });

const MAX_STEPS = 100; // loop.ts

const tool = {
  name: "lookup",
  description: "Look something up",
  inputSchema: z.object({ q: z.string() }),
  trust: "sandboxed" as const,
  execute: async () => ({ ok: true }),
};
const call = { calls: [{ name: "lookup", input: { q: "x" } }] };

test("a run that exceeds max_steps tool-using turns fails with a message that says how to continue", async () => {
  const s = makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL });
  appendEvent(s.id, { type: "user.message", text: "go" });
  await runWithMockModel(s.id, scriptedModel(Array.from({ length: MAX_STEPS + 5 }, () => call)), [tool]);

  expect(getSession(s.id)!.status).toBe("ERROR");
  const error = getSnapshot(s.id).find((e) => e.payload.type === "error");
  expect(error?.payload).toMatchObject({ message: `Stopped after ${MAX_STEPS} tool-using turns without new input. Resume or send a message to continue.`, retryable: false });
});

test("a run within the cap finishes normally", async () => {
  const s = makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL });
  appendEvent(s.id, { type: "user.message", text: "go" });
  await runWithMockModel(s.id, scriptedModel([call, call, { text: "done" }]), [tool]);
  expect(getSession(s.id)!.status).toBe("FINISHED");
});

test("only a person's message or approval counts as human input", () => {
  const s = makeSession();
  const typed = appendEvent(s.id, { type: "user.message", text: "hi" });
  appendEvent(s.id, { type: "user.message", text: "keep going", source: "continuation" });
  appendEvent(s.id, { type: "user.message", text: "beat", source: "heartbeat" });
  expect(latestHumanInputSeq(s.id)).toBe(typed.seq);
  const approval = appendEvent(s.id, { type: "approval.decided", callId: "c", approved: true });
  expect(latestHumanInputSeq(s.id)).toBe(approval.seq);
});
