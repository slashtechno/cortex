// Runs one claimed run to its end, appending every step to the task log. Holds nothing durable in memory.
import type { Delta, Usage } from "@cortex/shared";
import type { Store, Run } from "../store/index.ts";
import type { ModelChunk, ModelProvider } from "../ports/model.ts";
import { SYSTEM_TEXT, toMessages } from "./context.ts";

export type LoopDeps = { store: Store; model: ModelProvider; onDelta: (taskId: string, d: Delta | null) => void };

const MAX_STEPS = 50;

export async function runLoop(deps: LoopDeps, run: Run, signal: AbortSignal): Promise<void> {
  const { store, model } = deps;
  const task = store.task(run.taskId);
  if (!task) return;
  const total: Usage = { input: 0, cached: 0, output: 0 };

  if (!store.events(task.id).some((e) => e.type === "context.set")) store.append(task.id, "context.set", { system: SYSTEM_TEXT, tools: [] }, run.id);
  store.append(task.id, "run.started", { runId: run.id, trigger: run.trigger, model: task.model, attended: run.attended }, run.id);

  const finish = (status: "done" | "error" | "aborted", error?: string) =>
    store.task(task.id) &&
    store.tx(() => {
      store.appendIn(task.id, "run.finished", { runId: run.id, status, usage: total, ...(error ? { error } : {}) }, run.id);
      store.finishRun(run.id, status);
    });

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const live: Delta = { runId: run.id, text: "", thinking: "" };
      let done: Extract<ModelChunk, { type: "done" }> | undefined;
      const seen = store.events(task.id);
      const readSeq = seen.at(-1)?.seq ?? 0;
      for await (const c of model.stream({ model: task.model, messages: toMessages(seen), tools: [], signal })) {
        if (c.type === "text") live.text += c.delta;
        else if (c.type === "thinking") live.thinking += c.delta;
        else done = c;
        if (c.type !== "done") deps.onDelta(task.id, { ...live });
      }
      if (!done) throw new Error("The model ended without a result");
      total.input += done.usage.input;
      total.cached += done.usage.cached;
      total.output += done.usage.output;
      store.append(task.id, "message.assistant", { runId: run.id, text: live.text, ...(live.thinking ? { thinking: live.thinking } : {}), toolCalls: done.toolCalls, usage: done.usage }, run.id);
      // Tools arrive in M2; until then a tool call ends the run with a visible result.
      for (const c of done.toolCalls) store.append(task.id, "tool.finished", { callId: c.callId, ok: false, output: "No tools are available yet." }, run.id);
      // Input that arrived after this step read the log is answered before the run ends.
      const newer = store.events(task.id, readSeq).some((e) => e.type === "message.user" || e.type === "notice");
      if (!done.toolCalls.length && !newer) return void finish("done");
    }
    void finish("error", `Stopped after ${MAX_STEPS} steps.`);
  } catch (e) {
    if (signal.aborted) return void finish("aborted");
    void finish("error", e instanceof Error ? e.message : String(e));
  } finally {
    deps.onDelta(task.id, null);
  }
}
