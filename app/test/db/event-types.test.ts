// Every event type has an explicit decision for each consumer. Adding a type to the shared union
// without a row here fails to typecheck and fails the coverage test below.
import { describe, expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";
import { EventPayload, type EventType } from "@cortex/shared";

const { appendEvent, deleteDeltaRange, getSnapshot, latestSeq } = await import("../../src/db/events.ts");
const { searchChats } = await import("../../src/db/chatSearch.ts");
const { buildMessages, CONTENT_EVENT_TYPES } = await import("../../src/run/messages.ts");

interface Decision {
  /** Becomes part of the model's context in buildMessages. */
  inModelContext: boolean;
  /** Text is searchable through search_chats. */
  ftsIndexed: boolean;
  /** Streaming delta that deleteDeltaRange removes. */
  isDelta: boolean;
}

const DECISIONS: Record<EventType, Decision> = {
  "user.message": { inModelContext: true, ftsIndexed: true, isDelta: false },
  "assistant.delta": { inModelContext: false, ftsIndexed: false, isDelta: true },
  "assistant.message": { inModelContext: true, ftsIndexed: true, isDelta: false },
  "assistant.reasoning_delta": { inModelContext: false, ftsIndexed: false, isDelta: true },
  "assistant.reasoning": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "tool.call": { inModelContext: true, ftsIndexed: false, isDelta: false },
  "tool.result": { inModelContext: true, ftsIndexed: false, isDelta: false },
  "approval.requested": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "approval.decided": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "egress.denied": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "egress.decided": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "session.status_changed": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "session.interrupted": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "process.spawned": { inModelContext: false, ftsIndexed: false, isDelta: false },
  error: { inModelContext: false, ftsIndexed: false, isDelta: false },
  artifact: { inModelContext: false, ftsIndexed: false, isDelta: false },
  "history.compacted": { inModelContext: true, ftsIndexed: false, isDelta: false },
  "history.truncated": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "secret.leak_blocked": { inModelContext: false, ftsIndexed: false, isDelta: false },
  "secret.used": { inModelContext: false, ftsIndexed: false, isDelta: false },
};

// Events to append for one type; the marker sits in every free-text field so a stray index shows up.
function fixture(type: EventType, m: string): Parameters<typeof appendEvent>[1][] {
  const call = { type: "tool.call", callId: "c1", toolName: "t", args: { q: m }, trust: "sandboxed" } as const;
  switch (type) {
    case "user.message": return [{ type, text: m }];
    case "assistant.delta": return [{ type, ephemeral: true, text: m }];
    case "assistant.message": return [{ type, text: m }];
    case "assistant.reasoning_delta": return [{ type, ephemeral: true, text: m }];
    case "assistant.reasoning": return [{ type, text: m }];
    case "tool.call": return [call];
    case "tool.result": return [{ ...call, args: { q: "unrelated" } }, { type, callId: "c1", result: { q: m }, isError: false }];
    case "approval.requested": return [{ type, callId: "c1", toolName: "t", args: { q: m }, reason: m }];
    case "approval.decided": return [{ type, callId: "c1", approved: true }];
    case "egress.denied": return [{ type, host: m, port: 443 }];
    case "egress.decided": return [{ type, host: m, decision: "session" }];
    case "session.status_changed": return [{ type, from: "IDLE", to: "RUNNING" }];
    case "session.interrupted": return [{ type, reason: m }];
    case "process.spawned": return [{ type, processId: "p1", pid: 1, command: m }];
    case "error": return [{ type, message: m }];
    case "artifact": return [{ type, kind: "markdown", content: m }];
    case "history.compacted": return [{ type, summary: m, throughSeq: 0 }];
    case "history.truncated": return [{ type, afterSeq: 0 }];
    case "secret.leak_blocked": return [{ type, names: [m] }];
    case "secret.used": return [{ type, name: m, skill: "s" }];
  }
}

const unionTypes = EventPayload.options.map((o) => o.shape.type.value as EventType);

test("every type in the shared union has a decision", () => {
  expect(Object.keys(DECISIONS).sort()).toEqual([...unionTypes].sort());
});

test("every fixture is a valid payload of its own type", () => {
  for (const type of unionTypes) {
    for (const payload of fixture(type, "marker")) expect(EventPayload.safeParse(payload).success).toBe(true);
    expect(fixture(type, "marker").at(-1)!.type).toBe(type);
  }
});

test("the types buildMessages counts as content are exactly the replayed message types", () => {
  const replayed = unionTypes.filter((t) => DECISIONS[t].inModelContext && t !== "history.compacted");
  expect([...CONTENT_EVENT_TYPES].sort()).toEqual([...replayed].sort());
});

describe.each(unionTypes.map((t, i) => [t, `evmarker${i}zz`] as const))("%s", (type, marker) => {
  const decision = DECISIONS[type];

  function seed() {
    const session = makeSession();
    for (const payload of fixture(type, marker)) appendEvent(session.id, payload);
    return session;
  }

  test(`${decision.inModelContext ? "is" : "is not"} replayed into model context`, async () => {
    const session = seed();
    const messages = await buildMessages(session.id, "ollama-cloud", "deepseek-v4.1-flash", { checkBudget: false });
    expect(JSON.stringify(messages).includes(marker)).toBe(decision.inModelContext);
  });

  test(`${decision.ftsIndexed ? "is" : "is not"} indexed for search`, () => {
    const session = seed();
    const hit = searchChats(marker).some((r) => r.sessionId === session.id);
    expect(hit).toBe(decision.ftsIndexed);
  });

  test(`${decision.isDelta ? "is" : "is not"} removed by deleteDeltaRange`, () => {
    const session = seed();
    deleteDeltaRange(session.id, 1, latestSeq(session.id));
    const kept = getSnapshot(session.id).some((e) => e.payload.type === type);
    expect(kept).toBe(!decision.isDelta);
  });
});
