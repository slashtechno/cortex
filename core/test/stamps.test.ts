// The two times a model sees: every message from the log says when its event happened in UTC, and the request ends with the time now on the user's clock.
import { expect, test } from "bun:test";
import { systemText, toMessages } from "../src/loop/context.ts";
import { clockMessage } from "../src/ports/model.ts";
import { clockText } from "../src/schedules/timing.ts";
import { asked, rig, settled, sent } from "./helpers.ts";

const AT = Date.UTC(2026, 11, 6, 18, 41);

test("every message, result and notice says its own event's time, in UTC", () => {
  const events = [
    { seq: 1, at: AT, type: "message.user", data: { text: "start", requestId: "r1" } },
    { seq: 2, at: AT + 1000, type: "message.assistant", data: { text: "ok", toolCalls: [] } },
    { seq: 3, at: AT + 2000, type: "tool.finished", data: { callId: "c1", output: "out" } },
    { seq: 4, at: AT + 3000, type: "notice", data: { source: "schedule", text: "Due." } },
  ] as never;
  expect(toMessages(events).map((m) => m.text)).toEqual(["[2026-12-06T18:41:00Z]\nstart", "[2026-12-06T18:41:01Z]\nok", "[2026-12-06T18:41:02Z]\nout", "[2026-12-06T18:41:03Z]\n[schedule] Due."]);
});

test("the system text names the project and the folder, and carries no time of its own", () => {
  const text = systemText({ notes: "Notes.", skills: [], project: "Garden", folder: "projects/garden/t1" });
  expect(text).toContain("This task is in the project Garden.");
  expect(text).toContain("Its working folder is projects/garden/t1/.");
  // A prefix is frozen for the task's life, so a time in it would be read as the time now, however old it is.
  expect(text).not.toMatch(/\d{4}|\d\d:\d\d/);
});

test("a prefix written before the time moved to the request keeps its project and loses the start line", () => {
  const prefix = (system: string) => toMessages([{ seq: 1, at: AT, type: "context.set", data: { system, tools: [], notes: [], skills: [] } }] as never)[0]!.text;
  const start = "Monday, 7 December 2026 at 22:05 (Europe/Berlin, UTC+01:00)";
  expect(prefix(`Cortex works.\nThis task started on ${start}, in the project Garden.\nIts working folder is p/.\nNotes.`)).toBe(
    "Cortex works.\nThis task is in the project Garden.\nIts working folder is p/.\nNotes.",
  );
  expect(prefix(`Cortex works.\nThis task started on ${start}.\nIts working folder is p/.`)).toBe("Cortex works.\nIts working folder is p/.");
});

test("the clock line carries the user's clock, the zone's offset and the instant", () => {
  expect(clockText(AT, "Europe/Berlin")).toBe("Sunday, 6 December 2026 at 19:41 (Europe/Berlin, UTC+01:00; 2026-12-06T18:41:00Z)");
  expect(clockMessage("now")).toEqual({ role: "user", text: "[clock] The user's clock now: now." });
});

test("each request ends with a fresh clock line, and the history before it does not change between steps", async () => {
  let at = AT;
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "date" } }] }, { text: "done" }], { now: () => (at += 1000) });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "What time is it?");
  await asked(r.model, 1);
  await settled(r.store, t.id);
  const [first, second] = [r.model.requests[0]!, r.model.requests[1]!];
  expect(first.messages.at(-1)).toMatchObject({ role: "user", text: expect.stringContaining("[clock] The user's clock now:") });
  // The step after a tool result repeats every message it already sent, byte for byte: only the tail after them is new.
  expect(second.messages.slice(0, first.messages.length - 1)).toEqual(first.messages.slice(0, -1));
  expect(second.messages.at(-1)!.text).not.toBe(first.messages.at(-1)!.text);
  expect(sent(second).at(-1)).toMatchObject({ role: "tool" });
  r.close();
});

test("a structured background call carries the clock too", async () => {
  const r = rig([{ text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "title this");
  await settled(r.store, t.id);
  // The titler's call runs after the run; its system text says the time like any request.
  for (let i = 0; i < 100 && !r.model.objects.length; i++) await Bun.sleep(5);
  expect(r.model.objects.at(-1)?.system).toContain("[clock] The user's clock now:");
  r.close();
});
