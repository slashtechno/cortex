// Runs one claimed run until it ends or parks, appending every step to the task log. Holds nothing durable in memory.
import { COMPACT_AT, type Delta, type EventData, type SkillInfo, type TaskEvent, type Usage } from "@cortex/shared";
import type { Run } from "../store/index.ts";
import type { ModelChunk, ModelProvider } from "../ports/model.ts";
import type { Task } from "../store/index.ts";
import { toToolDef } from "../tools/index.ts";
import { closeOpen, openCalls } from "../gate/index.ts";
import { systemText, toMessages, updatesPrompt } from "./context.ts";
import type { Rendered } from "../notes/index.ts";
import { settleCall, Stopped, type CallDeps } from "./call.ts";
import { CONTEXT_FULL, KEEP_AT, compact, compactedSinceStep, isContextError, nextRequestTokens } from "./compact.ts";

export { compact } from "./compact.ts";
export { folderOf, runTool, MAYBE_RAN } from "./call.ts";

/** Which server and model a task's steps go to; `background` is for compaction. */
export type ModelFor = (task: Task) => { provider: ModelProvider; model: string };
/** What a task's prefix loads: its notes within the budget, and the skills' names and descriptions. */
export type Prefix = (task: Task) => Promise<{ notes: Rendered; skills: SkillInfo[] }>;
/** `contextWindow`: the task model's window in tokens, which automatic compaction works against. */
export type LoopDeps = CallDeps & { model: ModelFor; background: ModelFor; prefix: Prefix; contextWindow: (task: Task) => number };

/** Said once when a step returns reasoning but no text and no tool calls. */
export const NUDGE = "The last reply had reasoning but no text. Reply to the user with text now.";

// A thinking-only step is nudged once per run: a nudge notice after this run started means it already was.
function nudged(events: TaskEvent[], runId: string): boolean {
  const start = events.findLastIndex((e) => e.type === "run.started" && e.data.runId === runId);
  return events.slice(start + 1).some((e) => e.type === "notice" && !!e.data.nudge);
}

const MAX_STEPS = 50;

const isInput = (e: TaskEvent) => e.type === "message.user" || e.type === "notice";

// The model owes a step when input arrived after the last step read the log, or a tool result (or a staging) came back after it.
function needsModel(events: TaskEvent[]): boolean {
  const i = events.findLastIndex((e) => e.type === "message.assistant");
  const last = events[i];
  if (last?.type !== "message.assistant") return events.some(isInput);
  const read = last.data.readSeq ?? last.seq - 1;
  return events.some((e) => isInput(e) && e.seq > read) || events.slice(i + 1).some((e) => e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage"));
}

/**
 * A task's prefix is frozen in its first context.set (tools, notes, skills), so it stays byte-stable for the model server's cache.
 * An Updates run builds a fresh one each time instead: current tools and notes, and one prompt with the due wakes.
 */
async function ensureContext(deps: LoopDeps, task: Task, run: Run) {
  const events = deps.store.events(task.id);
  const updates = task.kind === "updates";
  const lastEnd = events.findLast((e) => e.type === "run.finished")?.seq ?? 0;
  if (updates ? events.some((e) => e.type === "context.set" && e.seq > lastEnd) : events.some((e) => e.type === "context.set")) return;
  let prefix: Awaited<ReturnType<Prefix>>;
  try {
    prefix = await deps.prefix(task);
  } catch (e) {
    console.error(`core: loading notes and skills failed: ${e instanceof Error ? e.message : e}`);
    prefix = { notes: { text: "", loaded: [], more: 0, tokens: 0, budget: 0 }, skills: [] };
  }
  const data: EventData["context.set"] = {
    system: systemText({ notes: prefix.notes.text, skills: prefix.skills, updates }),
    tools: [...deps.toolsFor(task).values()].filter((t) => !t.kinds || t.kinds.includes(task.kind)).map(toToolDef),
    notes: prefix.notes.loaded,
    notesMore: prefix.notes.more,
    skills: prefix.skills,
    ...(updates ? { prompt: updatesPrompt(events) } : {}),
  };
  deps.store.append(task.id, "context.set", data, run.id);
}

/** An Updates run that said something but never posted: its last reply becomes the post, so nothing it found is lost. */
function postFallback(deps: LoopDeps, task: Task, run: Run) {
  if (task.kind !== "updates") return;
  const events = deps.store.events(task.id);
  const start = events.findLastIndex((e) => e.type === "run.started" && e.data.runId === run.id);
  const mine = events.slice(start + 1);
  if (mine.some((e) => e.type === "post")) return;
  const last = mine.findLast((e) => e.type === "message.assistant" && e.data.text.trim());
  if (last?.type !== "message.assistant") return;
  const wake = events.slice(0, start).findLast((e) => e.type === "notice" && !!e.data.wake);
  const ref = wake?.type === "notice" ? wake.data.wake : undefined;
  deps.store.append(
    task.id,
    "post",
    { text: last.data.text.trim(), label: ref?.kind ?? "note", title: ref?.title ?? "Updates", ...(ref ? { wakeId: ref.id } : {}), notify: (ref && deps.store.wake(ref.id)?.notify) ?? true },
    run.id,
  );
}

export async function runLoop(deps: LoopDeps, run: Run, signal: AbortSignal): Promise<void> {
  const { store } = deps;
  const task = store.task(run.taskId);
  if (!task) return;
  const total: Usage = { input: 0, cached: 0, output: 0 };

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
  const window = deps.contextWindow(task);
  store.append(task.id, "run.started", { runId: run.id, trigger: run.trigger, model: target.model, attended: run.attended, contextWindow: window }, run.id);

  // Decided from the log alone, so a run taken over after a crash compacts at most once before its next step.
  const autoCompact = async () => {
    try {
      return (await compact(deps, task.id, signal, { runId: run.id, keep: Math.floor(KEEP_AT * window) })).compacted;
    } catch (e) {
      if (signal.aborted) throw new Stopped();
      throw new Error(`Compacting the context failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const finish = (status: "done" | "error" | "aborted", error?: string) =>
    store.task(task.id) &&
    store.tx(() => {
      if (status !== "done") closeOpen(store, task.id, status === "aborted" ? "the task was stopped" : "the run failed", run.id);
      store.append(task.id, "run.finished", { runId: run.id, status, usage: total, ...(error ? { error } : {}) }, run.id);
      store.finishRun(run.id, status);
    });

  try {
    for (let steps = 0; ; ) {
      if (signal.aborted) throw new Stopped();
      const events = store.events(task.id);
      const open = openCalls(events);
      if (open.length) {
        const ctx = events.findLast((e) => e.type === "context.set");
        const offered = new Set(ctx?.type === "context.set" ? ctx.data.tools.map((t) => t.name) : []);
        for (const c of open) if ((await settleCall(deps, task, run, c, offered, signal)) === "parked") return;
        continue;
      }
      if (!needsModel(events)) {
        postFallback(deps, task, run);
        return void finish("done");
      }
      const ctx = events.findLast((e) => e.type === "context.set");
      const tools = ctx?.type === "context.set" ? ctx.data.tools : [];
      const estimate = nextRequestTokens(events, tools);
      if (estimate >= COMPACT_AT * window) {
        if (!compactedSinceStep(events) && (await autoCompact())) continue;
        // Ollama cuts a prompt past num_ctx without an error, so a request that cannot fit is never sent.
        if (estimate >= window) throw new Error(CONTEXT_FULL);
      }
      if (steps++ >= MAX_STEPS) return void finish("error", `Stopped after ${MAX_STEPS} steps.`);

      const live: Delta = { runId: run.id, text: "", thinking: "" };
      let done: Extract<ModelChunk, { type: "done" }> | undefined;
      try {
        for await (const c of target.provider.stream({ model: target.model, messages: toMessages(events), tools, signal })) {
          if (c.type === "text") live.text += c.delta;
          else if (c.type === "thinking") live.thinking += c.delta;
          else done = c;
          if (c.type !== "done") deps.onDelta(task.id, { ...live });
        }
      } catch (e) {
        if (signal.aborted || !isContextError(e)) throw e;
        // The server refused the length: compact once and send the step again, else fail plainly.
        deps.onDelta(task.id, null);
        if (!compactedSinceStep(events) && (await autoCompact())) {
          steps--;
          continue;
        }
        throw new Error(CONTEXT_FULL);
      }
      if (signal.aborted) throw new Stopped();
      if (!done) throw new Error("The model ended without a result");
      total.input += done.usage.input;
      total.cached += done.usage.cached;
      total.output += done.usage.output;
      store.addRunUsage(run.id, done.usage);
      store.append(
        task.id,
        "message.assistant",
        { runId: run.id, text: live.text, ...(live.thinking ? { thinking: live.thinking } : {}), toolCalls: done.toolCalls, usage: done.usage, readSeq: events.at(-1)?.seq ?? 0 },
        run.id,
      );
      if (!live.text.trim() && live.thinking.trim() && !done.toolCalls.length && !nudged(events, run.id)) store.append(task.id, "notice", { source: "system", text: NUDGE, nudge: true }, run.id);
    }
  } catch (e) {
    if (signal.aborted || e instanceof Stopped) return void finish("aborted");
    void finish("error", e instanceof Error ? e.message : String(e));
  } finally {
    deps.onDelta(task.id, null);
  }
}
