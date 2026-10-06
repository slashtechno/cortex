// The model-generated title is written after a run ends, and only over the truncated first-message title.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";

let generated: string | Error = "Weather in New York";
let calls = 0;
await mockSrcModule<typeof import("../../src/classifier/auxModel.ts")>("classifier/auxModel.ts", () => ({
  callAuxModel: async () => {
    calls++;
    if (generated instanceof Error) throw generated;
    return generated;
  },
}));

const { appendEvent } = await import("../../src/db/events.ts");
const { getSession, setTitleIfUnset, renameSession } = await import("../../src/db/sessions.ts");
const { upgradeTitleAfterRun } = await import("../../src/sessions/generateTitle.ts");

function sessionWith(text: string) {
  const s = makeSession();
  appendEvent(s.id, { type: "user.message", text });
  setTitleIfUnset(s.id, text);
  return s;
}

test("replaces the truncated first-message title once the run has ended", async () => {
  const s = sessionWith("What's the weather like today in New York City?");
  await upgradeTitleAfterRun(s.id);
  expect(getSession(s.id)!.title).toBe("Weather in New York");
});

test("leaves a title the user renamed", async () => {
  const s = sessionWith("hello there");
  renameSession(s.id, "My own name");
  calls = 0;
  await upgradeTitleAfterRun(s.id);
  expect(getSession(s.id)!.title).toBe("My own name");
  expect(calls).toBe(0);
});

test("does not ask the model again once the session has its generated title", async () => {
  const s = sessionWith("plan a trip");
  await upgradeTitleAfterRun(s.id);
  calls = 0;
  await upgradeTitleAfterRun(s.id);
  expect(calls).toBe(0);
});

test("a failed generation keeps the fallback title", async () => {
  const s = sessionWith("what is a monad");
  generated = new Error("model unreachable");
  await upgradeTitleAfterRun(s.id);
  expect(getSession(s.id)!.title).toBe("what is a monad");
  generated = "Weather in New York";
});

test("continuation and scheduler messages never seed a title", async () => {
  const s = makeSession();
  appendEvent(s.id, { type: "user.message", text: "heartbeat tick", source: "heartbeat" });
  setTitleIfUnset(s.id, "heartbeat tick");
  calls = 0;
  await upgradeTitleAfterRun(s.id);
  expect(calls).toBe(0);
});
