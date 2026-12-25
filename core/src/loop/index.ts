// Runs one claimed run until it ends or parks, appending every step to the task log. Holds nothing durable in memory.
import type { Delta, SkillInfo, TaskEvent, Usage } from "@cortex/shared";
import { plainError } from "../net/errors.ts";
import { runReply, type Run } from "../store/index.ts";
import { isTooLarge, type ModelChunk, type ModelProvider } from "../ports/model.ts";
import type { Task } from "../store/index.ts";
import { toToolDef } from "../tools/index.ts";
import { closeOpen, openCalls } from "../gate/index.ts";
import { attachedImages, givenSystem, readUpTo, systemText, toMessages, updateText, type Clock } from "./context.ts";
import type { Rendered } from "../notes/index.ts";
import { folderOf, settleCall, Stopped, type CallDeps } from "./call.ts";
import { withImages } from "../tools/image.ts";
import { CONTEXT_FULL, KEEP_AT, compact, compactedSinceStep, nextRequestTokens } from "./compact.ts";
import { isContextError, retried, type RetryPolicy } from "./retry.ts";

export { folderOf, runTool, toolContext, MAYBE_RAN, type ToolPorts } from "./call.ts";
export { compact } from "./compact.ts";

/** A run whose last steps made the same calls and got the same results this many times is stuck, with or without a step limit. */
export const REPEATS = 5;

/** Whether this run's last REPEATS model steps were identical calls with identical results. */
export function repeating(events: TaskEvent[], runId: string): boolean {
  const results = new Map<string, string>();
  for (const e of events) if (e.type === "tool.finished") results.set(e.data.callId, e.data.output);
  const steps = events.filter((e) => e.type === "message.assistant" && e.data.runId === runId && e.data.toolCalls.length).slice(-REPEATS);
  if (steps.length < REPEATS) return false;
  const key = (e: TaskEvent) => (e.type === "message.assistant" ? JSON.stringify(e.data.toolCalls.map((c) => [c.tool, c.args, results.get(c.callId)])) : "");
  return steps.every((e) => key(e) === key(steps[0]!));
}

/** Which server and model a task's steps go to; `background` is for compaction. */
export type ModelFor = (task: Task) => { provider: ModelProvider; model: string };
/** What a task's prefix loads: its notes within the budget, the skills' names and descriptions, and its project. */
type Prefix = (task: Task) => Promise<{ notes: Rendered; skills: SkillInfo[]; project?: string; browser?: string | undefined; variables: string[] }>;
/** `vision`: whether a task's model can view images, as its server reports; `retry`: how a failed model request is tried again. */
export type LoopDeps = CallDeps & {
  model: ModelFor;
  background: ModelFor;
  prefix: Prefix;
  vision: (task: Task) => Promise<boolean>;
  clock: Clock;
  retry: RetryPolicy;
  backgroundWindow: (task: Task) => Promise<number>;
};

/** Said once when a step returns reasoning but no text and no tool calls. */
const NUDGE = "The last reply had reasoning but no text. Reply to the user with text now.";
const OVERSIZE = "The images were too large to send together (HTTP 413), so they are named instead. Read them one at a time to view them.";

// A thinking-only step is nudged once per run: a nudge notice after this run started means it already was.
function nudged(events: TaskEvent[], runId: string): boolean {
  const start = events.findLastIndex((e) => e.type === "run.started" && e.data.runId === runId);
  return events.slice(start + 1).some((e) => e.type === "notice" && !!e.data.nudge);
}

const isInput = (e: TaskEvent) => e.type === "message.user" || e.type === "notice";

// The model owes a step when input arrived after the last step read the log, or a tool result (or a staging) came back after it.
function needsModel(events: TaskEvent[]): boolean {
  const i = events.findLastIndex((e) => e.type === "message.assistant");
  const last = events[i];
  if (last?.type !== "message.assistant") return events.some(isInput);
  const read = readUpTo(last);
  return events.some((e) => isInput(e) && e.seq > read) || events.slice(i + 1).some((e) => e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage"));
}

/**
 * A task's first run sets its prefix. Later runs keep it byte for byte, so a local server's cache holds: changed notes, skills,
 * project, browser or variables are sent after the conversation as a context.updated, and tools, which are code, get a context.set with the same system text.
 */
async function ensureContext(deps: LoopDeps, task: Task, run: Run) {
  const events = deps.store.events(task.id);
  // A scheduled run's task becomes a chat once the user writes in it.
  const kind = task.kind === "scheduled" && events.some((e) => e.type === "message.user") ? "chat" : task.kind;
  const tools = [...deps.toolsFor(task).values()].filter((t) => !t.kinds || t.kinds.includes(kind)).map(toToolDef);
  const last = events.findLast((e) => e.type === "context.set");
  let prefix: Awaited<ReturnType<Prefix>> | null = null;
  try {
    prefix = await deps.prefix(task);
  } catch (e) {
    console.error(`core: loading notes and skills failed: ${e instanceof Error ? e.message : e}`);
  }
  const parts = prefix && {
    notes: prefix.notes.text,
    skills: prefix.skills,
    folder: folderOf(task),
    ...(prefix.project ? { project: prefix.project } : {}),
    ...(prefix.browser ? { browser: prefix.browser } : {}),
    variables: prefix.variables,
  };
  const loaded = prefix ? { notes: prefix.notes.loaded, notesMore: prefix.notes.more, skills: prefix.skills } : { notes: [], notesMore: 0, skills: [] };
  if (!last) {
    // A first prefix that failed to load goes without notes and skills rather than holding the run.
    deps.store.append(task.id, "context.set", { system: systemText(parts ?? { notes: "", skills: [], folder: folderOf(task) }), tools, ...loaded }, run.id);
    return;
  }
  // A failed load says nothing: the task keeps what it was given.
  const changed = !!parts && systemText(parts) !== givenSystem(events);
  if (changed) deps.store.append(task.id, "context.updated", { system: systemText(parts), text: updateText(parts), ...loaded }, run.id);
  if (JSON.stringify(last.data.tools) === JSON.stringify(tools)) return;
  // Same system text; the notes and skills listed are the ones the task now has.
  const { summary: _s, keepFrom: _k, auto: _a, ...kept } = last.data;
  deps.store.append(task.id, "context.set", { ...kept, ...(changed ? loaded : {}), tools }, run.id);
}

/** A scheduled run that found nothing worth the user's time is recorded as quiet on its schedule; Home and push leave it out. */
function recordQuiet(deps: LoopDeps, task: Task, run: Run) {
  if (task.kind !== "scheduled" || run.trigger !== "schedule" || !task.scheduleId) return;
  const events = deps.store.events(task.id);
  // A follow-up set in this task is another schedule's run.
  const due = events.findLast((e) => e.type === "notice" && e.data.source === "schedule");
  if (due?.type !== "notice" || due.data.ref !== task.scheduleId) return;
  if (runReply(events, run.id) === null) deps.store.setScheduleResult(task.scheduleId, "quiet", "Nothing to report.", task.id);
}

export async function runLoop(deps: LoopDeps, run: Run, signal: AbortSignal): Promise<void> {
  const { store } = deps;
  const task = store.task(run.taskId);
  if (!task) return;
  const total: Usage = { input: 0, cached: 0, output: 0 };
  /** The model step under way: what it has streamed, and the last event it had read. */
  let step: { live: Delta; readSeq: number } | null = null;

  await ensureContext(deps, task, run);
  let target: ReturnType<ModelFor>;
  try {
    target = deps.model(task);
  } catch (e) {
    store.tx(() => {
      store.append(task.id, "run.started", { runId: run.id, trigger: run.trigger, model: task.model, attended: run.attended }, run.id);
      store.append(task.id, "run.finished", { runId: run.id, status: "error", error: e instanceof Error ? e.message : String(e), usage: total }, run.id);
      store.finishRun(run.id, "error");
    });
    return;
  }
  // Read again before each step: an Ollama model not loaded yet is budgeted against the setting until a step loads it.
  let window = await deps.contextWindow(task);
  store.append(task.id, "run.started", { runId: run.id, trigger: run.trigger, model: target.model, attended: run.attended, contextWindow: window }, run.id);

  const onWait = (retrying: Delta["retrying"]) => deps.onDelta(task.id, { runId: run.id, text: "", thinking: "", retrying });

  // Decided from the log alone, so a run taken over after a crash compacts at most once before its next step.
  const autoCompact = async () => {
    const within = AbortSignal.any([signal, AbortSignal.timeout(deps.limits().compactMinutes * 60_000)]);
    try {
      const once = () => compact(deps, task.id, within, { runId: run.id, keep: Math.floor(KEEP_AT * window) });
      return (await retried(once, { ...deps.retry, signal: within, onWait })).compacted;
    } catch (e) {
      if (signal.aborted) throw new Stopped();
      throw new Error(`Compacting the context failed: ${plainError(e)}`);
    } finally {
      deps.onDelta(task.id, null);
    }
  };

  const finish = (status: "done" | "error" | "aborted", error?: string) =>
    store.task(task.id) &&
    store.tx(() => {
      // What the user saw of a step that was stopped or failed stays in the log.
      if (step?.live.text.trim()) store.append(task.id, "message.assistant", { runId: run.id, text: step.live.text, toolCalls: [], readSeq: step.readSeq }, run.id);
      if (status !== "done") closeOpen(store, task.id, status === "aborted" ? "the task was stopped" : "the run failed", run.id);
      store.append(task.id, "run.finished", { runId: run.id, status, usage: total, ...(error ? { error } : {}) }, run.id);
      store.finishRun(run.id, status);
      if (status === "done") recordQuiet(deps, task, run);
    });

  try {
    for (let steps = 0; ; ) {
      if (signal.aborted) throw new Stopped();
      if (steps > 0) window = await deps.contextWindow(task);
      const events = store.events(task.id);
      const tools = events.findLast((e) => e.type === "context.set")?.data.tools ?? [];
      const open = openCalls(events);
      if (open.length) {
        const offered = new Set(tools.map((t) => t.name));
        for (const c of open) if ((await settleCall(deps, task, run, c, offered, signal, window)) === "parked") return;
        continue;
      }
      if (!needsModel(events)) return void finish("done");
      const estimate = nextRequestTokens(events, tools, deps.clock);
      if (estimate >= (deps.limits().compactAt / 100) * window) {
        if (!compactedSinceStep(events) && (await autoCompact())) continue;
        // Ollama cuts a prompt past num_ctx without an error, so a request that cannot fit is never sent.
        if (estimate >= window) throw new Error(CONTEXT_FULL);
      }
      const maxSteps = deps.limits().maxSteps;
      if (maxSteps > 0 && steps >= maxSteps) return void finish("error", `Stopped after ${maxSteps} steps (Settings, Limits).`);
      steps++;
      if (repeating(events, run.id)) return void finish("error", `Stopped: the same calls returned the same results ${REPEATS} times in a row.`);

      const messages = await withImages(toMessages(events, deps.clock), { box: deps.box, cwd: folderOf(store.task(task.id) ?? task), vision: await deps.vision(task) });
      const live: Delta = { runId: run.id, text: "", thinking: "" };
      const readSeq = events.at(-1)?.seq ?? 0;
      step = { live, readSeq };
      const ask = async () => {
        live.text = live.thinking = "";
        let done: Extract<ModelChunk, { type: "done" }> | undefined;
        for await (const c of target.provider.stream({ model: target.model, messages, tools, signal })) {
          if (c.type === "text") live.text += c.delta;
          else if (c.type === "thinking") live.thinking += c.delta;
          else done = c;
          if (c.type !== "done") deps.onDelta(task.id, { ...live });
        }
        return done;
      };
      let done: Awaited<ReturnType<typeof ask>>;
      try {
        done = await retried(ask, { ...deps.retry, signal, onWait });
      } catch (e) {
        if (signal.aborted) throw e;
        // Too many bytes: send the step once more with its images named, and say so in the task.
        if (isTooLarge(e) && attachedImages(events) > 0) {
          deps.onDelta(task.id, null);
          store.append(task.id, "notice", { source: "system", text: OVERSIZE, oversize: true }, run.id);
          steps--;
          step = null;
          continue;
        }
        if (!isContextError(e)) throw e;
        // The server refused the length: compact once and send the step again, else fail plainly.
        deps.onDelta(task.id, null);
        if (!compactedSinceStep(events) && (await autoCompact())) {
          steps--;
          step = null;
          continue;
        }
        throw new Error(CONTEXT_FULL);
      }
      if (signal.aborted) throw new Stopped();
      if (!done) throw new Error("The model ended without a result");
      total.input += done.usage.input;
      total.cached += done.usage.cached;
      total.output += done.usage.output;
      store.append(
        task.id,
        "message.assistant",
        { runId: run.id, text: live.text, ...(live.thinking ? { thinking: live.thinking } : {}), toolCalls: done.toolCalls, usage: done.usage, readSeq },
        run.id,
      );
      step = null;
      if (done.cut && !done.toolCalls.length) return void finish("error", "The reply was cut off at the model's output limit.");
      if (!live.text.trim() && live.thinking.trim() && !done.toolCalls.length && !nudged(events, run.id)) store.append(task.id, "notice", { source: "system", text: NUDGE, nudge: true }, run.id);
    }
  } catch (e) {
    if (signal.aborted || e instanceof Stopped) return void finish("aborted");
    void finish("error", plainError(e));
  } finally {
    deps.onDelta(task.id, null);
  }
}
