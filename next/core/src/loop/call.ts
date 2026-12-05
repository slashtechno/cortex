// Takes one open tool call to its result: gate it, run it, or park on the user. Also finishes calls a crash cut off.
import type { Delta } from "@cortex/shared";
import { newId, type Run, type Store, type Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { ToolContext, ToolResult, ToolSpec } from "../tools/index.ts";
import { ask, check, notRun, type OpenCall } from "../gate/index.ts";

export type CallDeps = {
  store: Store;
  box: Box;
  tools: Map<string, ToolSpec>;
  onDelta: (taskId: string, d: Delta | null) => void;
  jobs: ToolContext["jobs"];
  spawnChild: (parent: Task, o: { title: string; prompt: string }) => Task;
};

/** A task's folder; a child works in its parent's. */
export const folderOf = (t: Task) => `projects/${t.projectSlug}/${t.parentId ?? t.id}`;

export const MAYBE_RAN = "Cortex restarted while this was running, so it may or may not have finished. Check its effects before running it again.";
const LIVE_TAIL = 4000;

export class Stopped extends Error {}

/** "parked" when the call now waits on the user; the run must exit holding nothing. */
export async function settleCall(deps: CallDeps, task: Task, run: Run, c: OpenCall, offered: Set<string>, signal: AbortSignal): Promise<"done" | "parked"> {
  const { store } = deps;
  const callId = c.call.callId;
  const finish = (ok: boolean, output: string, extra: Omit<ToolResult, "ok" | "output"> & { maybeRan?: boolean } = {}) =>
    void store.append(task.id, "tool.finished", { callId, ok, output, ...extra }, run.id);

  const spec = offered.has(c.call.tool) ? deps.tools.get(c.call.tool) : undefined;
  if (!spec) return finish(false, `There is no tool named ${c.call.tool}.`), "done";
  const parsed = spec.schema.safeParse(c.call.args);
  if (!parsed.success) return finish(false, `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`), "done";
  const args = parsed.data;

  const execute = async () => {
    const executionId = newId("x");
    store.append(task.id, "tool.started", { callId, executionId }, run.id);
    let tail = "";
    const live: Delta = { runId: run.id, text: "", thinking: "" };
    try {
      const r = await spec.run(args, {
        box: deps.box,
        task,
        cwd: folderOf(task),
        owner: { projectId: task.projectId, taskId: task.id },
        jobs: deps.jobs,
        spawnChild: (o) => deps.spawnChild(task, o),
        callId,
        executionId,
        signal,
        onOutput: (text) => {
          tail = (tail + text).slice(-LIVE_TAIL);
          deps.onDelta(task.id, { ...live, tool: { callId, output: tail } });
        },
      });
      const { ok, output, filesChanged, ...refs } = r;
      finish(ok, output, { ...(filesChanged?.length ? { filesChanged } : {}), ...refs });
      for (const path of filesChanged ?? []) deps.store.changed("file", path);
    } catch (e) {
      if (signal.aborted) {
        finish(false, tail ? `${tail.trimEnd()}\n[Stopped]` : "Stopped.");
        throw new Stopped();
      }
      finish(false, e instanceof Error ? e.message : String(e));
    } finally {
      deps.onDelta(task.id, null);
    }
    return "done" as const;
  };

  // Started but never finished: the process died mid-call.
  if (c.started) return spec.replay === "safe" ? execute() : (finish(false, MAYBE_RAN, { maybeRan: true }), "done");

  if (c.gated) {
    if (c.gated.verdict === "run") return execute();
    if (c.gated.verdict === "deny") return finish(false, notRun(c.call, c.gated.reason)), "done";
    const action = c.gated.actionId ? store.action(c.gated.actionId) : null;
    if (action?.state === "approved") return execute();
    if (action?.state === "pending") return store.parkRun(run.id), "parked";
    return finish(false, notRun(c.call, "no approval was given")), "done";
  }

  const verdict = check(spec.gate(args), { mode: task.mode, attended: run.attended });
  if (verdict.verdict === "run") {
    store.append(task.id, "tool.gated", { callId, ...verdict }, run.id);
    return execute();
  }
  if (verdict.verdict === "deny") {
    store.tx(() => {
      store.append(task.id, "tool.gated", { callId, ...verdict }, run.id);
      finish(false, notRun(c.call, verdict.reason));
    });
    return "done";
  }
  ask(store, { run, callId, tool: spec.name, args: c.call.args, verdict });
  return "parked";
}
