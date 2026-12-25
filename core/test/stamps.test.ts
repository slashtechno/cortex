// The one time a model sees: every input from the log says when its event happened, on the user's clock.
import { expect, test } from "bun:test";
import { systemText, toMessages } from "../src/loop/context.ts";
import { rig, settled } from "./helpers.ts";

const AT = Date.UTC(2026, 11, 6, 18, 41);

test("each input from the log says its own event's time on the user's clock; replies and results do not", () => {
  const events = [
    { seq: 1, at: AT, type: "message.user", data: { text: "start", requestId: "r1" } },
    { seq: 2, at: AT + 1000, type: "message.assistant", data: { text: "ok", toolCalls: [{ callId: "c1", tool: "write", args: {} }] } },
    { seq: 3, at: AT + 2000, type: "tool.finished", data: { callId: "c1", output: "out" } },
    { seq: 4, at: AT + 3000, type: "notice", data: { source: "schedule", text: "Due." } },
    { seq: 5, at: AT + 4000, type: "action.settled", data: { actionId: "a", callId: "c1", decision: "expired", staged: true } },
    { seq: 6, at: AT + 5000, type: "action.applied", data: { actionId: "a", callId: "c1", ok: true, output: "done" } },
  ] as never;
  expect(toMessages(events, (at) => `+${at - AT}`).map((m) => m.text)).toEqual([
    "[+0]\nstart",
    "ok",
    "out",
    "[+3000]\n[schedule] Due.",
    "[+4000]\n[system] The staged write expired and did not run.",
    "[+5000]\n[system] The user applied the staged write; it ran. Result:\ndone",
  ]);
});

test("the system text names the project and the folder, and carries no time of its own", () => {
  const text = systemText({ notes: "Notes.", skills: [], project: "Garden", folder: "projects/garden/t1" });
  expect(text).toContain("This task is in the project Garden.");
  expect(text).toContain("projects/garden/t1/");
  // A prefix is frozen for the task's life, so a time in it would be read as the time now, however old it is.
  expect(text).not.toMatch(/\d{4}|\d\d:\d\d/);
});

test("a file read mid-run reaches the model exactly as it is, and earlier messages do not change between steps", async () => {
  let at = AT;
  await using r = rig([{ text: "", calls: [{ tool: "read", args: { path: "notes.txt" } }] }, { text: "done" }], {
    now: () => (at += 60_000),
  });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.box.files.set(`projects/home/${t.id}/notes.txt`, "Last line.");
  r.send(t.id, "Read my notes");
  await settled(r.store, t.id);
  const [first, second] = r.model.requests.map((q) => q.messages);
  expect(second!.at(-1)).toMatchObject({ role: "tool", text: "Last line." });
  // What a server cached for one step is still the start of the next.
  expect(second!.slice(0, first!.length)).toEqual(first!);
});
