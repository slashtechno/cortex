// Input that arrives long after the event before it says when it arrived, from its own event, so the rendering never changes.
import { expect, test } from "bun:test";
import { STAMP_GAP_MS, toMessages } from "../src/loop/context.ts";

test("a message or notice after an hour's quiet carries its own time; one soon after does not", () => {
  const H = STAMP_GAP_MS;
  const events = [
    { seq: 1, at: 0, type: "message.user", data: { text: "start", requestId: "r1" } },
    { seq: 2, at: 1000, type: "message.assistant", data: { text: "ok", toolCalls: [] } },
    { seq: 3, at: 2000, type: "message.user", data: { text: "soon", requestId: "r2" } },
    { seq: 4, at: 2000 + 3 * H, type: "notice", data: { source: "schedule", text: "Due.", schedule: { id: "s", kind: "follow-up", title: "T", instruction: "" } } },
    { seq: 5, at: 2001 + 3 * H, type: "message.user", data: { text: "and now", requestId: "r3" } },
  ] as never;
  const clock = (at: number) => `T+${at}`;
  expect(toMessages(events, clock).map((m) => m.text)).toEqual(["start", "ok", "soon", `[T+${2000 + 3 * H}]\n[follow-up] Due.`, "and now"]);
  expect(toMessages(events).map((m) => m.text)).toEqual(["start", "ok", "soon", "[follow-up] Due.", "and now"]);
});
