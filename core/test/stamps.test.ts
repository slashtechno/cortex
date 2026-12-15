// The two times a model sees: every input from the log says when its event happened in UTC, and the request ends with the time now on the user's clock.
import { expect, test } from "bun:test";
import { systemText, toMessages } from "../src/loop/context.ts";
import { withClock } from "../src/ports/model.ts";
import { clockText } from "../src/schedules/timing.ts";
import { asked, rig, settled, sent } from "./helpers.ts";

const AT = Date.UTC(2026, 11, 6, 18, 41);

test("each input from the log says its own event's time, in UTC; replies and results do not", () => {
  const events = [
    { seq: 1, at: AT, type: "message.user", data: { text: "start", requestId: "r1" } },
    { seq: 2, at: AT + 1000, type: "message.assistant", data: { text: "ok", toolCalls: [{ callId: "c1", tool: "write", args: {} }] } },
    { seq: 3, at: AT + 2000, type: "tool.finished", data: { callId: "c1", output: "out" } },
    { seq: 4, at: AT + 3000, type: "notice", data: { source: "schedule", text: "Due." } },
    { seq: 5, at: AT + 4000, type: "action.settled", data: { actionId: "a", callId: "c1", decision: "expired", staged: true } },
    { seq: 6, at: AT + 5000, type: "action.applied", data: { actionId: "a", callId: "c1", ok: true, output: "done" } },
  ] as never;
  expect(toMessages(events).map((m) => m.text)).toEqual([
    "[2026-12-06T18:41:00Z]\nstart",
    "ok",
    "out",
    "[2026-12-06T18:41:03Z]\n[schedule] Due.",
    "[2026-12-06T18:41:04Z]\n[system] The staged write expired and did not run.",
    "[2026-12-06T18:41:05Z]\n[system] The user applied the staged write; it ran. Result:\ndone",
  ]);
});

test("the system text names the project and the folder, and carries no time of its own", () => {
  const text = systemText({ notes: "Notes.", skills: [], project: "Garden", folder: "projects/garden/t1" });
  expect(text).toContain("This task is in the project Garden.");
  expect(text).toContain("Its working folder is projects/garden/t1/.");
  // A prefix is frozen for the task's life, so a time in it would be read as the time now, however old it is.
  expect(text).not.toMatch(/\d{4}|\d\d:\d\d/);
});

test("the clock line carries the user's clock, the zone's offset and the instant", () => {
  expect(clockText(AT, "Europe/Berlin")).toBe("Sunday, 6 December 2026 at 19:41 (Europe/Berlin, UTC+01:00; 2026-12-06T18:41:00Z)");
  // At the end of a tool result or input, never a message of its own after one.
  expect(withClock([{ role: "tool", callId: "c", tool: "web_fetch", text: "Page." }], "now")).toEqual([
    { role: "tool", callId: "c", tool: "web_fetch", text: "Page.\n\n[clock] The user's clock now: now." },
  ]);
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

test("a title is asked for without a clock", async () => {
  const r = rig([{ text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "title this");
  await settled(r.store, t.id);
  for (let i = 0; i < 100 && !r.model.objects.length; i++) await Bun.sleep(5);
  expect(r.model.objects.at(-1)?.system).not.toContain("[clock]");
  r.close();
});
