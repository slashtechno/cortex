// Runs one claimed run until it ends or parks, appending every step to the task log. Holds nothing durable in memory.
import type { Delta, TaskEvent, Usage } from "@cortex/shared";
import type { Run, Store } from "../store/index.ts";
import type { ModelChunk, ModelProvider } from "../ports/model.ts";
import type { Box } from "../ports/box.ts";
import { toToolDef, type ToolSpec } from "../tools/index.ts";
import { closeOpen, openCalls } from "../gate/index.ts";
import { SYSTEM_TEXT, toMessages } from "./context.ts";
import { settleCall, Stopped } from "./call.ts";

export { compact } from "./compact.ts";

export type LoopDeps = { store: Store; model: ModelProvider; box: Box; tools: Map<string, ToolSpec>; onDelta: (taskId: string, d: Delta | null) => void };

const MAX_STEPS = 50;

const isInput = (e: TaskEvent) => e.type === "message.user" || e.type === "notice";

// The model owes a step when input arrived after the last step read the log, or a tool result came back after it.
function needsModel(events: TaskEvent[]): boolean {
  const i = events.findLastIndex((e) => e.type === "message.assistant");
  const last = events[i];
  if (last?.type !== "message.assistant") return events.some(isInput);
  const read = last.data.readSeq ?? last.seq - 1;
  return events.some((e) => isInput(e) && e.seq > read) || events.slice(i + 1).some((e) => e.type === "tool.finished");
}

export async function runLoop(deps: LoopDeps, run: Run, signal: AbortSignal): Promise<void> {
  const { store, model } = deps;
  const task = store.task(run.taskId);
  if (!task) return;
  const total: Usage = { input: 0, cached: 0, output: 0 };

  if (!store.events(task.id).some((e) => e.type === "context.set"))
    store.append(task.id, "context.set", { system: SYSTEM_TEXT, tools: [...deps.tools.values()].map(toToolDef) }, run.id);
  store.append(task.id, "run.started", { runId: run.id, trigger: run.trigger, model: task.model, attended: run.attended }, run.id);

  const finish = (status: "done" | "error" | "aborted", error?: string) =>
    store.task(task.id) &&
    store.tx(() => {
      if (status !== "done") closeOpen(store, task.id, status === "aborted" ? "Not run: the task was stopped." : "Not run: the run failed.", run.id);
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
      if (!needsModel(events)) return void finish("done");
      if (steps++ >= MAX_STEPS) return void finish("error", `Stopped after ${MAX_STEPS} steps.`);

      const ctx = events.findLast((e) => e.type === "context.set");
      const tools = ctx?.type === "context.set" ? ctx.data.tools : [];
      const live: Delta = { runId: run.id, text: "", thinking: "" };
      let done: Extract<ModelChunk, { type: "done" }> | undefined;
      for await (const c of model.stream({ model: task.model, messages: toMessages(events), tools, signal })) {
        if (c.type === "text") live.text += c.delta;
        else if (c.type === "thinking") live.thinking += c.delta;
        else done = c;
        if (c.type !== "done") deps.onDelta(task.id, { ...live });
      }
      if (signal.aborted) throw new Stopped();
      if (!done) throw new Error("The model ended without a result");
      total.input += done.usage.input;
      total.cached += done.usage.cached;
      total.output += done.usage.output;
      store.append(
        task.id,
        "message.assistant",
        { runId: run.id, text: live.text, ...(live.thinking ? { thinking: live.thinking } : {}), toolCalls: done.toolCalls, usage: done.usage, readSeq: events.at(-1)?.seq ?? 0 },
        run.id,
      );
    }
  } catch (e) {
    if (signal.aborted || e instanceof Stopped) return void finish("aborted");
    void finish("error", e instanceof Error ? e.message : String(e));
  } finally {
    deps.onDelta(task.id, null);
  }
}
