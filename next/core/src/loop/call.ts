// Takes one open tool call to its result: gate it, run it, or park on the user. Also finishes calls a crash cut off.
import type { Delta } from "@cortex/shared";
import { newId, type Run, type Store, type Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { ToolSpec } from "../tools/index.ts";
import { ask, check, type OpenCall } from "../gate/index.ts";

export type CallDeps = { store: Store; box: Box; tools: Map<string, ToolSpec>; onDelta: (taskId: string, d: Delta | null) => void };

export const MAYBE_RAN = "Cortex restarted while this was running, so it may or may not have finished. Check its effects before running it again.";
const LIVE_TAIL = 4000;

export class Stopped extends Error {}

/** "parked" when the call now waits on the user; the run must exit holding nothing. */
export async function settleCall(deps: CallDeps, task: Task, run: Run, c: OpenCall, offered: Set<string>, signal: AbortSignal): Promise<"done" | "parked"> {
  const { store } = deps;
  const callId = c.call.callId;
  const finish = (ok: boolean, output: string, extra: { maybeRan?: boolean; filesChanged?: string[] } = {}) =>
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
        cwd: `projects/${task.projectSlug}/${task.id}`,
        owner: { projectId: task.projectId, taskId: task.id },
        callId,
        executionId,
        signal,
        onOutput: (text) => {
          tail = (tail + text).slice(-LIVE_TAIL);
          deps.onDelta(task.id, { ...live, tool: { callId, output: tail } });
        },
      });
      finish(r.ok, r.output, r.filesChanged?.length ? { filesChanged: r.filesChanged } : {});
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
    if (c.gated.verdict === "deny") return finish(false, c.gated.reason), "done";
    const action = c.gated.actionId ? store.action(c.gated.actionId) : null;
    if (action?.state === "approved") return execute();
    if (action?.state === "pending") return store.parkRun(run.id), "parked";
    return finish(false, "Not run."), "done";
  }

  const verdict = check(spec.gate(args), { mode: task.mode, attended: run.attended });
  if (verdict.verdict === "run") {
    store.append(task.id, "tool.gated", { callId, ...verdict }, run.id);
    return execute();
  }
  if (verdict.verdict === "deny") {
    store.tx(() => {
      store.append(task.id, "tool.gated", { callId, ...verdict }, run.id);
      finish(false, `Denied: ${verdict.reason}`);
    });
    return "done";
  }
  ask(store, { run, callId, tool: spec.name, args: c.call.args, verdict });
  return "parked";
}
