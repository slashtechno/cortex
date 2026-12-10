import { expect, test } from "bun:test";
import { emptyView, itemsBefore, prependItems, reduce, replay, windowed, type TaskEvent } from "../src/index.ts";

const U = { input: 1, cached: 0, output: 1 };
const log: TaskEvent[] = [
  { seq: 1, at: 1, type: "context.set", data: { system: "s", tools: [] } },
  { seq: 2, at: 2, type: "message.user", data: { text: "hi", requestId: "r1" } },
  { seq: 3, at: 3, type: "run.started", data: { runId: "r", trigger: "message", model: "m", attended: true } },
  {
    seq: 4,
    at: 4,
    type: "message.assistant",
    data: {
      runId: "r",
      text: "",
      toolCalls: [
        { callId: "c", tool: "read", args: {} },
        { callId: "d", tool: "bash", args: { command: "ls" } },
      ],
      usage: U,
    },
  },
  { seq: 5, at: 5, type: "tool.gated", data: { callId: "c", verdict: "run", by: "mode", reason: "Reads run without asking." } },
  { seq: 6, at: 6, type: "tool.started", data: { callId: "c", executionId: "x1" } },
  { seq: 7, at: 9, type: "tool.finished", data: { callId: "c", ok: true, output: "done" } },
  { seq: 8, at: 10, type: "tool.gated", data: { callId: "d", verdict: "ask", by: "mode", reason: "Strict asks.", actionId: "a1" } },
  { seq: 9, at: 20, type: "action.settled", data: { actionId: "a1", callId: "d", decision: "approved" } },
  { seq: 10, at: 21, type: "run.started", data: { runId: "r", trigger: "message", model: "m", attended: true } },
  { seq: 11, at: 22, type: "tool.started", data: { callId: "d", executionId: "x2" } },
  { seq: 12, at: 25, type: "tool.finished", data: { callId: "d", ok: true, output: "a b" } },
  { seq: 13, at: 26, type: "message.assistant", data: { runId: "r", text: "hello", toolCalls: [], usage: { input: 1, cached: 1, output: 1 } } },
  { seq: 14, at: 27, type: "run.finished", data: { runId: "r", status: "done", usage: { input: 2, cached: 1, output: 2 } } },
];

test("a snapshot at any point plus the rest equals a full replay", () => {
  const full = replay(log);
  for (let cut = 0; cut <= log.length; cut++) expect(replay(log.slice(cut), replay(log.slice(0, cut)))).toEqual(full);
});

test("replaying events the view already has changes nothing", () => {
  const full = replay(log);
  expect(replay(log, full)).toBe(full);
});

test("the folded view shows the turn, its gate decisions and timings", () => {
  const v = replay(log);
  expect(v.status).toBe("idle");
  expect(v.items.map((i) => i.kind)).toEqual(["user", "tool", "tool", "assistant"]);
  expect(v.items[1]).toMatchObject({ state: "ok", output: "done", gate: { verdict: "run" }, startedAt: 6, finishedAt: 9 });
  expect(v.items[2]).toMatchObject({ state: "ok", decision: "approved", actionId: "a1", startedAt: 22, finishedAt: 25 });
  expect(v.usage).toEqual({ input: 2, cached: 1, output: 2 });
});

test("a pending ask makes the task wait, and settling it resumes", () => {
  const parked = replay(log.slice(0, 8));
  expect(parked.status).toBe("waiting");
  // The usage of the steps so far shows while the run is parked.
  expect(parked.usage).toEqual(U);
  expect(parked.run).not.toBeNull();
  expect(parked.items[2]).toMatchObject({ state: "waiting", actionId: "a1" });
  const approved = replay(log.slice(8, 9), parked);
  expect(approved.status).toBe("running");
  expect(approved.items[2]).toMatchObject({ state: "queued", decision: "approved" });
});

test("a call that may have run, and a compaction, both show", () => {
  const v = replay([
    ...log.slice(0, 6),
    { seq: 7, at: 7, type: "tool.finished", data: { callId: "c", ok: false, output: "restarted", maybeRan: true } },
    { seq: 8, at: 8, type: "context.set", data: { system: "s", tools: [], summary: "- earlier", keepFrom: 2 } },
  ]);
  expect(v.items[1]).toMatchObject({ state: "error", maybeRan: true });
  expect(v.items.at(-1)).toEqual({ kind: "compact", seq: 8, summary: "- earlier" });
});

test("a truncated log replays from a fresh view on the new epoch", () => {
  const cut = [...log.slice(0, 1), { seq: 15, at: 30, type: "message.user", data: { text: "edited", requestId: "r2" } } as TaskEvent];
  const v = replay(cut, emptyView(1));
  expect(v.epoch).toBe(1);
  expect(v.items).toEqual([{ kind: "user", seq: 15, at: 30, text: "edited" }]);
});

test("a failed run leaves a visible error", () => {
  const v = reduce(replay(log.slice(0, 3)), { seq: 4, at: 4, type: "run.finished", data: { runId: "r", status: "error", error: "Ollama 500", usage: { input: 0, cached: 0, output: 0 } } });
  expect(v.status).toBe("error");
  expect(v.items.at(-1)).toEqual({ kind: "error", seq: 4, text: "Ollama 500" });
  expect(emptyView().items).toEqual([]);
});

test("a job's end, reported later by a notice or a job call, updates the line that started it", () => {
  const start: TaskEvent[] = [
    ...log.slice(0, 3),
    {
      seq: 4,
      at: 4,
      type: "message.assistant",
      data: {
        runId: "r",
        text: "",
        toolCalls: [
          { callId: "b", tool: "bash", args: { command: "sleep 20", background: true } },
          { callId: "k", tool: "agent", args: {} },
        ],
        usage: U,
      },
    },
    { seq: 5, at: 5, type: "tool.finished", data: { callId: "b", ok: true, output: "Started", job: { id: "j_1", state: "running" } } },
    { seq: 6, at: 6, type: "tool.finished", data: { callId: "k", ok: true, output: "Started child", child: { id: "t_c", state: "running" } } },
  ];
  const v = replay(start);
  expect(v.items[1]).toMatchObject({ job: { id: "j_1", state: "running" } });
  const ended = replay([{ seq: 7, at: 9, type: "notice", data: { source: "job", ref: "j_1", text: "done", job: { id: "j_1", state: "done", exitCode: 0, ms: 4 } } }], v);
  expect(ended.items[1]).toMatchObject({ job: { id: "j_1", state: "done", exitCode: 0, ms: 4 } });
  expect(ended.items.at(-1)).toMatchObject({ kind: "notice", source: "job", ref: "j_1" });
  const viaTool = replay([{ seq: 7, at: 9, type: "tool.finished", data: { callId: "zzz", ok: true, output: "", jobs: [{ id: "j_1", state: "stopped", exitCode: 143 }] } }], v);
  expect(viaTool.items[1]).toMatchObject({ job: { state: "stopped" } });
  const child = replay([{ seq: 7, at: 9, type: "notice", data: { source: "child", ref: "t_c", text: "x", child: { id: "t_c", state: "failed" } } }], v);
  expect(child.items[2]).toMatchObject({ child: { id: "t_c", state: "failed" } });
});

// Three turns with distinct ids, so a window can cut between them.
const turns: TaskEvent[] = [0, 1, 2].flatMap((k) =>
  log.slice(k ? 1 : 0).map((e): TaskEvent => {
    const seq = e.seq + k * 13;
    const ids = JSON.parse(JSON.stringify(e.data).replace(/"(c|d|a1|x1|x2|r1)"/g, `"$1_${k}"`));
    return { ...e, seq, data: ids } as TaskEvent;
  }),
);

test("a windowed snapshot plus later events plus every Load earlier page equals a full replay", () => {
  const full = replay(turns);
  expect(full.items).toHaveLength(12);
  for (const n of [1, 2, 3, 5, 100])
    for (let cut = 0; cut <= turns.length; cut++) {
      let v = replay(turns.slice(cut), windowed(replay(turns.slice(0, cut)), n));
      for (let pages = 0; v.earlier > 0 && pages < 20; pages++) v = prependItems(v, itemsBefore(full, v.items[0]!.seq, n));
      expect({ ...v, earlier: 0 }).toEqual(full);
      expect(v.earlier).toBe(0);
    }
});

test("a window never splits the tool calls of one step", () => {
  const v = windowed(replay(turns), 1);
  expect(v.items.map((i) => i.kind)).toEqual(["assistant"]);
  const w = windowed(replay(turns), 2);
  expect(w.items.map((i) => i.kind)).toEqual(["tool", "tool", "assistant"]);
  expect(w.earlier).toBe(9);
});

test("a user message carries its attachments to the view", () => {
  const v = replay([{ seq: 1, at: 1, type: "message.user", data: { text: "look", requestId: "r", attachments: ["a.png"] } }]);
  expect(v.items[0]).toMatchObject({ kind: "user", text: "look", attachments: ["a.png"] });
});

test("a message and a reply carry when they were written", () => {
  const v = replay([
    { seq: 1, at: 1000, type: "message.user", data: { text: "hi", requestId: "r1" } },
    { seq: 2, at: 2000, type: "message.assistant", data: { runId: "r", text: "hello", toolCalls: [], usage: U } },
  ]);
  expect(v.items).toMatchObject([
    { kind: "user", seq: 1, at: 1000 },
    { kind: "assistant", seq: 2, at: 2000 },
  ]);
});
