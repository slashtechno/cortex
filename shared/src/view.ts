// One reducer from events to the task view, used by the server snapshot, the live stream and the web.
import { listsFound } from "./events.ts";
import type { ChildStatus, Decision, Delta, GateBy, GateTarget, JobStatus, LoadedMemory, NoticeSource, RunTrigger, SkillInfo, TaskEvent, Usage, Verdict } from "./events.ts";

/** `staged`: held for the user to approve while the run went on without it. */
export type ToolState = "queued" | "waiting" | "staged" | "running" | "ok" | "error";

export type ToolItem = {
  kind: "tool";
  seq: number;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  state: ToolState;
  output?: string;
  gate?: { verdict: Verdict; by: GateBy; reason: string };
  target?: GateTarget;
  actionId?: string;
  decision?: Decision;
  /** When the user approved or denied it. */
  decidedAt?: number;
  maybeRan?: boolean;
  filesChanged?: string[];
  /** The background job this call started, kept current by later notices and `job` calls. */
  job?: JobStatus;
  /** The child task this call started, and when its last run ended, from the notice that said so. */
  child?: ChildStatus;
  childEndedAt?: number;
  startedAt?: number;
  finishedAt?: number;
};

export type TaskItem =
  | { kind: "user"; seq: number; at: number; text: string; attachments?: string[] }
  | { kind: "assistant"; seq: number; at: number; text: string; thinking?: string }
  | ToolItem
  /** `found`: a schedule's list of what is new, which asked no model. */
  | { kind: "notice"; seq: number; at: number; source: NoticeSource; text: string; ref?: string; nudge?: boolean; found?: boolean }
  | { kind: "compact"; seq: number; summary: string; auto?: boolean }
  /** The task was given its changed memories, skills or project. */
  | { kind: "context"; seq: number; at: number }
  | { kind: "error"; seq: number; text: string };

/** An input that wakes the agent and so starts a turn: the user's message, or a notice from another task, a schedule, a child or a job. */
export const startsTurn = (i: TaskItem): boolean => i.kind === "user" || (i.kind === "notice" && i.source !== "system" && !i.nudge);

export type TaskStatus = "idle" | "running" | "waiting" | "error";

export type TaskView = {
  seq: number;
  /** Bumped by edit-and-retry; a client holding another epoch must take a fresh snapshot. */
  epoch: number;
  status: TaskStatus;
  run: { id: string; trigger: RunTrigger; model: string } | null;
  /** The latest run failed or was stopped, so Resume can take it up. */
  unfinished?: boolean;
  items: TaskItem[];
  /** Every model step so far, including the steps of a run still going or parked. */
  usage: Usage;
  live: Delta | null;
  /** Calls waiting on the user; kept apart from `items` so a windowed view still knows the task waits. */
  asks: string[];
  /** What the latest prefix loaded: memories and skills, for the inspector. */
  context: { memories: LoadedMemory[]; more: number; skills: SkillInfo[] } | null;
  /** Items before the first one held here, which "Load earlier" fetches. */
  earlier: number;
  /** The context against the model's window; see `ContextWindow`. */
  window?: ContextWindow | null;
};

/**
 * `used`: the latest request's input tokens, null until a step after the latest compaction. `size`: the model's window,
 * null when unknown. `system` and `tools`: estimates of the prefix.
 */
export type ContextWindow = { used: number | null; size: number | null; system: number; tools: number };

export const CHARS_PER_TOKEN = 4;
/** The one token estimate: about four characters a token in English. Each model tokenizes differently; where a server reports a count, that is used instead. */
export const estimateTokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

export const emptyView = (epoch = 0): TaskView => ({
  seq: 0,
  epoch,
  status: "idle",
  run: null,
  items: [],
  usage: { input: 0, cached: 0, output: 0 },
  live: null,
  asks: [],
  context: null,
  earlier: 0,
  window: null,
});

const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output });

const settledStatus = (v: TaskView) => (v.asks.length ? "waiting" : v.run ? "running" : "idle");
const unask = (v: TaskView, callId: string) => (v.asks = v.asks.filter((c) => c !== callId));

/** Pure: returns a new view. Events at or below the view's seq are ignored, so replays are harmless. */
export function reduce(view: TaskView, e: TaskEvent): TaskView {
  if (e.seq <= view.seq) return view;
  const v: TaskView = { ...view, seq: e.seq, items: view.items };
  const push = (item: TaskItem) => (v.items = [...v.items, item]);
  const tool = (callId: string, patch: (t: ToolItem) => Partial<ToolItem>) => (v.items = v.items.map((i) => (i.kind === "tool" && i.callId === callId ? { ...i, ...patch(i) } : i)));
  // An end reported later updates the line that started the job or child.
  const jobEnd = (j: JobStatus) => (v.items = v.items.map((i) => (i.kind === "tool" && i.job?.id === j.id ? { ...i, job: { ...i.job, ...j } } : i)));
  // A continued child has a line per call: only the one still running ends.
  const childEnd = (c: ChildStatus, at: number) =>
    (v.items = v.items.map((i) => (i.kind === "tool" && i.child?.id === c.id && i.child.state === "running" ? { ...i, child: c, childEndedAt: at } : i)));
  switch (e.type) {
    case "context.set":
      if (e.data.summary) push({ kind: "compact", seq: e.seq, summary: e.data.summary, ...(e.data.auto ? { auto: true } : {}) });
      v.context = { memories: e.data.memories ?? [], more: e.data.memoriesMore ?? 0, skills: e.data.skills ?? [] };
      // Only a compaction makes the last reported size stale.
      v.window = { used: e.data.summary ? null : (v.window?.used ?? null), size: v.window?.size ?? null, system: estimateTokens(e.data.system), tools: estimateTokens(JSON.stringify(e.data.tools)) };
      break;
    case "context.updated":
      push({ kind: "context", seq: e.seq, at: e.at });
      v.context = { memories: e.data.memories, more: e.data.memoriesMore, skills: e.data.skills };
      break;
    case "message.user":
      push({ kind: "user", seq: e.seq, at: e.at, text: e.data.text, ...(e.data.attachments?.length ? { attachments: e.data.attachments } : {}) });
      break;
    case "notice":
      push({
        kind: "notice",
        seq: e.seq,
        at: e.at,
        source: e.data.source,
        text: e.data.text,
        ...(e.data.ref ? { ref: e.data.ref } : {}),
        ...(e.data.nudge ? { nudge: true } : {}),
        ...(listsFound(e.data) ? { found: true } : {}),
      });
      if (e.data.job) jobEnd(e.data.job);
      if (e.data.child) childEnd(e.data.child, e.at);
      break;
    case "run.started":
      v.run = { id: e.data.runId, trigger: e.data.trigger, model: e.data.model };
      v.unfinished = false;
      if (e.data.contextWindow) v.window = { used: null, system: 0, tools: 0, ...v.window, size: e.data.contextWindow };
      v.status = settledStatus(v);
      break;
    case "message.assistant":
      v.live = null;
      if (e.data.usage) {
        v.usage = addUsage(v.usage, e.data.usage);
        if (v.window) v.window = { ...v.window, used: e.data.usage.input + e.data.usage.cached };
      }
      if (e.data.text || e.data.thinking) push({ kind: "assistant", seq: e.seq, at: e.at, text: e.data.text, thinking: e.data.thinking });
      for (const c of e.data.toolCalls) push({ kind: "tool", seq: e.seq, callId: c.callId, tool: c.tool, args: c.args, state: "queued" });
      break;
    case "tool.gated": {
      const { verdict, by, reason, actionId, target } = e.data;
      tool(e.data.callId, () => ({
        gate: { verdict, by, reason },
        ...(target ? { target } : {}),
        ...(verdict === "ask" ? { state: "waiting" as const, actionId } : verdict === "stage" ? { state: "staged" as const, actionId, finishedAt: e.at } : {}),
      }));
      if (verdict === "ask") {
        v.asks = [...v.asks, e.data.callId];
        v.status = "waiting";
      }
      break;
    }
    case "action.settled":
      unask(v, e.data.callId);
      tool(e.data.callId, (t) => ({
        decision: e.data.decision,
        ...(e.data.decision !== "expired" ? { decidedAt: e.at } : {}),
        state: e.data.decision !== "approved" ? t.state : t.state === "waiting" ? "queued" : t.state === "staged" ? "running" : t.state,
        ...(e.data.staged && e.data.decision === "approved" ? { startedAt: e.at, finishedAt: undefined } : {}),
      }));
      v.status = settledStatus(v);
      break;
    case "action.applied": {
      const { ok, output, maybeRan, filesChanged, job } = e.data;
      tool(e.data.callId, () => ({ state: ok ? "ok" : "error", output, maybeRan, filesChanged, job, finishedAt: e.at }));
      break;
    }
    case "tool.started":
      tool(e.data.callId, () => ({ state: "running", startedAt: e.at, finishedAt: undefined }));
      break;
    case "tool.finished": {
      const { ok, output, maybeRan, filesChanged, job, child } = e.data;
      tool(e.data.callId, (t) => ({ state: ok ? "ok" : "error", output, maybeRan, filesChanged, job, child, startedAt: t.startedAt ?? e.at, finishedAt: e.at }));
      for (const j of e.data.jobs ?? []) jobEnd(j);
      unask(v, e.data.callId);
      v.status = settledStatus(v);
      break;
    }
    case "run.finished":
      v.run = null;
      v.unfinished = e.data.status !== "done";
      v.asks = [];
      v.live = null;
      v.status = e.data.status === "error" ? "error" : "idle";
      if (e.data.status === "error") push({ kind: "error", seq: e.seq, text: e.data.error ?? "The run failed." });
      if (e.data.status === "aborted") push({ kind: "notice", seq: e.seq, at: e.at, source: "system", text: "Stopped." });
      break;
  }
  return v;
}

export const replay = (events: TaskEvent[], from: TaskView = emptyView()): TaskView => events.reduce(reduce, from);

/** Applies a live frame; ignored when no run is active. */
export const withDelta = (view: TaskView, d: Delta | null): TaskView => (view.run && (!d || d.runId === view.run.id) ? { ...view, live: d } : view);

/** Keeps the latest `n` items, never splitting the items of one event (a step and its calls share a seq). */
export function windowed(view: TaskView, n: number): TaskView {
  if (view.items.length <= n) return view;
  let from = view.items.length - n;
  while (from > 0 && view.items[from - 1]!.seq === view.items[from]!.seq) from--;
  return { ...view, items: view.items.slice(from), earlier: view.earlier + from };
}

/** The page "Load earlier" fetches: up to `n` items before `beforeSeq`, cut the same way, and how many remain before them. */
export function itemsBefore(view: TaskView, beforeSeq: number, n: number): { items: TaskItem[]; earlier: number } {
  const older = view.items.filter((i) => i.seq < beforeSeq);
  const page = windowed({ ...view, items: older, earlier: 0 }, n);
  return { items: page.items, earlier: page.earlier };
}

/** Puts a fetched page in front of the held items. */
export const prependItems = (view: TaskView, page: { items: TaskItem[]; earlier: number }): TaskView => ({ ...view, items: [...page.items, ...view.items], earlier: page.earlier });
