// One reducer from events to the task view, used by the server snapshot, the live stream and the web.
import type { Delta, RunTrigger, TaskEvent, Usage } from "./events.ts";

export type TaskItem =
  | { kind: "user"; seq: number; text: string }
  | { kind: "assistant"; seq: number; text: string; thinking?: string; streaming: boolean }
  | { kind: "tool"; seq: number; callId: string; tool: string; args: Record<string, unknown>; state: "running" | "ok" | "error"; output?: string }
  | { kind: "notice"; seq: number; source: string; text: string }
  | { kind: "error"; seq: number; text: string };

export type TaskStatus = "idle" | "running" | "error";

export type TaskView = {
  seq: number;
  status: TaskStatus;
  run: { id: string; trigger: RunTrigger; model: string } | null;
  items: TaskItem[];
  usage: Usage;
  live: Delta | null;
};

export const emptyView = (): TaskView => ({ seq: 0, status: "idle", run: null, items: [], usage: { input: 0, cached: 0, output: 0 }, live: null });

const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output });

/** Pure: returns a new view. Events at or below the view's seq are ignored, so replays are harmless. */
export function reduce(view: TaskView, e: TaskEvent): TaskView {
  if (e.seq <= view.seq) return view;
  const v: TaskView = { ...view, seq: e.seq, items: view.items };
  const push = (item: TaskItem) => (v.items = [...v.items, item]);
  switch (e.type) {
    case "context.set":
      break;
    case "message.user":
      push({ kind: "user", seq: e.seq, text: e.data.text });
      break;
    case "notice":
      push({ kind: "notice", seq: e.seq, source: e.data.source, text: e.data.text });
      break;
    case "run.started":
      v.status = "running";
      v.run = { id: e.data.runId, trigger: e.data.trigger, model: e.data.model };
      break;
    case "message.assistant":
      v.live = null;
      if (e.data.text || e.data.thinking) push({ kind: "assistant", seq: e.seq, text: e.data.text, thinking: e.data.thinking, streaming: false });
      for (const c of e.data.toolCalls) push({ kind: "tool", seq: e.seq, callId: c.callId, tool: c.tool, args: c.args, state: "running" });
      break;
    case "tool.finished":
      v.items = v.items.map((i) => (i.kind === "tool" && i.callId === e.data.callId ? { ...i, state: e.data.ok ? "ok" : "error", output: e.data.output } : i));
      break;
    case "run.finished":
      v.status = e.data.status === "error" ? "error" : "idle";
      v.run = null;
      v.live = null;
      v.usage = addUsage(v.usage, e.data.usage);
      if (e.data.status === "error") push({ kind: "error", seq: e.seq, text: e.data.error ?? "The run failed." });
      if (e.data.status === "aborted") push({ kind: "notice", seq: e.seq, source: "system", text: "Stopped." });
      break;
  }
  return v;
}

export const replay = (events: TaskEvent[], from: TaskView = emptyView()): TaskView => events.reduce(reduce, from);

/** Applies a live frame; ignored when no run is active. */
export const withDelta = (view: TaskView, d: Delta | null): TaskView => (view.run && (!d || d.runId === view.run.id) ? { ...view, live: d } : view);
