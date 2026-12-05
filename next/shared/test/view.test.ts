import { expect, test } from "bun:test";
import { emptyView, reduce, replay, type TaskEvent } from "../src/index.ts";

const log: TaskEvent[] = [
  { seq: 1, at: 1, type: "context.set", data: { system: "s", tools: [] } },
  { seq: 2, at: 2, type: "message.user", data: { text: "hi", requestId: "r1" } },
  { seq: 3, at: 3, type: "run.started", data: { runId: "r", trigger: "message", model: "m", attended: true } },
  { seq: 4, at: 4, type: "message.assistant", data: { runId: "r", text: "", toolCalls: [{ callId: "c", tool: "bash", args: {} }], usage: { input: 1, cached: 0, output: 1 } } },
  { seq: 5, at: 5, type: "tool.finished", data: { callId: "c", ok: true, output: "done" } },
  { seq: 6, at: 6, type: "message.assistant", data: { runId: "r", text: "hello", toolCalls: [], usage: { input: 1, cached: 1, output: 1 } } },
  { seq: 7, at: 7, type: "run.finished", data: { runId: "r", status: "done", usage: { input: 2, cached: 1, output: 2 } } },
];

test("a snapshot at any point plus the rest equals a full replay", () => {
  const full = replay(log);
  for (let cut = 0; cut <= log.length; cut++) expect(replay(log.slice(cut), replay(log.slice(0, cut)))).toEqual(full);
});

test("replaying events the view already has changes nothing", () => {
  const full = replay(log);
  expect(replay(log, full)).toBe(full);
});

test("the folded view shows the turn", () => {
  const v = replay(log);
  expect(v.status).toBe("idle");
  expect(v.items.map((i) => i.kind)).toEqual(["user", "tool", "assistant"]);
  expect(v.items[1]).toMatchObject({ state: "ok", output: "done" });
  expect(v.usage).toEqual({ input: 2, cached: 1, output: 2 });
});

test("a failed run leaves a visible error", () => {
  const v = reduce(replay(log.slice(0, 3)), { seq: 4, at: 4, type: "run.finished", data: { runId: "r", status: "error", error: "Ollama 500", usage: { input: 0, cached: 0, output: 0 } } });
  expect(v.status).toBe("error");
  expect(v.items.at(-1)).toEqual({ kind: "error", seq: 4, text: "Ollama 500" });
  expect(emptyView().items).toEqual([]);
});
