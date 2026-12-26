// Takes one open tool call to its result: gate it, run it, park on the user or stage it. Also finishes calls a crash cut off.
import { NOT_RUN, type Delta, type Settings } from "@cortex/shared";
import { appFolder, folderOf, newId, type Run, type Store, type Task } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Reviewer } from "../ports/reviewer.ts";
import type { Web } from "../ports/web.ts";
import type { Browser } from "../ports/browser.ts";
import type { ChildOrder, ContinuedChild, ToolContext, ToolResult, ToolServices, ToolSpec } from "../tools/index.ts";
import { check, hold, notRun, type OpenCall } from "../gate/index.ts";
import { capResult, resultLimit } from "./cap.ts";
import { saveGiven } from "./given.ts";

export type CallDeps = {
  store: Store;
  box: Box;
  /** Every tool a task can call now: the built-ins and its project's connection tools. */
  toolsFor: (task: Task) => Map<string, ToolSpec>;
  onDelta: (taskId: string, d: Delta | null) => void;
  jobs: ToolContext["jobs"];
  spawnChild: (parent: Task, o: { title: string; prompt: string }) => Task;
  steerChild: (parent: Task, o: ChildOrder & { callId: string }) => ContinuedChild;
  web: Web;
  browser: Browser;
  reviewer: () => Reviewer | null;
  now: () => number;
  services: ToolServices;
  /** The task model's window in tokens, which compaction and the result cap work against. */
  contextWindow: (task: Task) => Promise<number>;
  /** Settings, Limits, read at each use so a change applies to running tasks. */
  limits: () => Settings;
};

export { folderOf };

/** The ports every call's context carries, from the loop or from a schedule's source read. */
export type ToolPorts = Pick<CallDeps, "box" | "jobs" | "web" | "browser" | "services"> & { limits: () => Pick<Settings, "uploadMb"> };

/** A call's context: the ports, the task's folder and owner, and the call's own fields. */
export const toolContext = (p: ToolPorts, task: Task, call: Pick<ToolContext, "callId" | "executionId" | "signal" | "resultChars" | "onOutput" | "spawnChild" | "steerChild">): ToolContext => ({
  box: p.box,
  jobs: p.jobs,
  web: p.web,
  browser: p.browser,
  services: p.services,
  task,
  cwd: folderOf(task),
  owner: { projectId: task.projectId, taskId: task.id },
  fileBytes: p.limits().uploadMb * 1024 ** 2,
  ...call,
});

const ASKED = 3;

/** The user's latest messages, oldest first; a child's come from its parent, since its own first message is the parent model's. */
export function askedBy(store: Store, task: Task): string[] {
  return store
    .events(task.parentId ?? task.id)
    .flatMap((e) => (e.type === "message.user" && !e.data.requestId.startsWith("child-start:") ? [e.data.text] : []))
    .slice(-ASKED);
}

// "title is required" teaches more than zod's "expected string, received undefined".
const issueText = (i: { path: PropertyKey[]; message: string }) => {
  const name = i.path.join(".") || "input";
  return i.message.endsWith("received undefined") ? `${name} is required` : `${name}: ${i.message}`;
};

export const MAYBE_RAN = "Cortex restarted while this was running, so it may or may not have finished. Check its effects before running it again.";
const LIVE_TAIL = 4000;

export class Stopped extends Error {
  /** `tail`: the output a tool had given when it was stopped. */
  constructor(readonly tail = "") {
    super();
  }
}

/** Runs a tool's effect, streaming its output tail as a delta. Throws only when stopped. */
export async function runTool(
  deps: CallDeps,
  task: Task,
  spec: ToolSpec,
  args: unknown,
  o: { callId: string; executionId: string; runId: string; signal: AbortSignal; window: number },
): Promise<Omit<ToolResult, "files">> {
  let tail = "";
  const live: Delta = { runId: o.runId, text: "", thinking: "" };
  try {
    const limit = resultLimit(o.window, deps.limits());
    const { files, ...r } = await spec.run(
      args,
      toolContext(deps, task, {
        callId: o.callId,
        executionId: o.executionId,
        resultChars: limit,
        signal: o.signal,
        spawnChild: (c) => deps.spawnChild(task, c),
        steerChild: (c) => deps.steerChild(task, { ...c, callId: o.callId }),
        onOutput: (text) => {
          tail = (tail + text).slice(-LIVE_TAIL);
          deps.onDelta(task.id, { ...live, tool: { callId: o.callId, output: tail } });
        },
      }),
    );
    for (const path of r.filesChanged ?? []) deps.store.changed("file", path);
    const output = await capResult(deps.box, r.output, { cwd: folderOf(task), executionId: o.executionId, limit });
    // After the cap, so a long result still says where its files are.
    return { ...r, output: [output, ...(await saveGiven(deps.box, folderOf(task), files ?? [], deps.limits().uploadMb * 1024 ** 2))].join("\n") };
  } catch (e) {
    if (o.signal.aborted) throw new Stopped(tail);
    return { ok: false, output: e instanceof Error ? e.message : String(e) };
  } finally {
    deps.onDelta(task.id, null);
  }
}

/** "parked" when the call now waits on the user; the run must exit holding nothing. */
export async function settleCall(deps: CallDeps, task: Task, run: Run, c: OpenCall, offered: Set<string>, signal: AbortSignal, window: number): Promise<"done" | "parked"> {
  const { store } = deps;
  const callId = c.call.callId;
  const finish = (ok: boolean, output: string, extra: Omit<ToolResult, "ok" | "output" | "items" | "files"> & { maybeRan?: boolean } = {}) =>
    void store.append(task.id, "tool.finished", { callId, ok, output, ...extra }, run.id);

  const spec = offered.has(c.call.tool) ? deps.toolsFor(task).get(c.call.tool) : undefined;
  if (!spec) return (finish(false, `${NOT_RUN} this task has no tool named ${c.call.tool}. Its tools are: ${[...offered].join(", ")}.`), "done");
  const parsed = spec.schema.safeParse(c.call.args);
  if (!parsed.success) return (finish(false, `${NOT_RUN} invalid arguments. ${parsed.error.issues.map(issueText).join("; ")}. Call ${c.call.tool} again with them corrected.`), "done");
  const args = parsed.data;
  const refused = spec.check?.(args, { task, services: deps.services });
  if (refused) return (finish(false, `${NOT_RUN} ${refused}`), "done");

  const execute = async () => {
    const executionId = newId("x");
    store.append(task.id, "tool.started", { callId, executionId }, run.id);
    try {
      const { ok, output, filesChanged, items: _drop, ...refs } = await runTool(deps, task, spec, args, { callId, executionId, runId: run.id, signal, window });
      finish(ok, output, { ...(filesChanged?.length ? { filesChanged } : {}), ...refs });
    } catch (e) {
      if (!(e instanceof Stopped)) throw e;
      finish(false, `${e.tail ? `${e.tail.trimEnd()}\n` : ""}[Stopped while running, so it may have run in part]`);
      throw e;
    }
    return "done" as const;
  };

  // Started but never finished: the process died mid-call.
  if (c.started) return spec.replay === "safe" ? execute() : (finish(false, MAYBE_RAN, { maybeRan: true }), "done");

  if (c.gated) {
    if (c.gated.verdict === "run") return execute();
    if (c.gated.verdict === "deny") return (finish(false, notRun(c.call, c.gated.reason)), "done");
    const action = c.gated.actionId ? store.action(c.gated.actionId) : null;
    if (action?.state === "approved") return execute();
    if (action?.state === "pending") return (store.parkRun(run.id), "parked");
    return (finish(false, notRun(c.call, "no approval was given")), "done");
  }

  const { notes, schedules } = deps.services;
  const info = spec.gate(args, { task, browser: deps.browser, own: (maker) => store.ownWork(task, maker), note: notes.get, schedule: schedules.get, app: deps.jobs.appByName });
  const target = info && "target" in info && info.target ? { target: info.target } : {};
  // The mode may have changed since the run started; the gate reads it now.
  const mode = store.task(task.id)?.mode ?? task.mode;
  let verdict: Awaited<ReturnType<typeof check>>;
  try {
    // A message from the user during an unattended run makes the rest of it attended.
    verdict = await check(info, {
      tool: spec.name,
      mode,
      attended: store.run(run.id)?.attended ?? run.attended,
      rules: store.rules(),
      reviewer: deps.reviewer,
      signal,
      reviewMs: deps.limits().reviewerSeconds * 1000,
      folders: [folderOf(task), ...store.apps().flatMap((a) => (store.ownWork(task, a.taskId) ? [appFolder(a.name!)] : []))],
      asked: askedBy(store, task),
    });
  } catch (e) {
    if (signal.aborted) throw new Stopped();
    throw e;
  }
  if (verdict.verdict === "run") {
    store.append(task.id, "tool.gated", { callId, ...verdict, ...target }, run.id);
    return execute();
  }
  if (verdict.verdict === "deny") {
    store.tx(() => {
      store.append(task.id, "tool.gated", { callId, ...verdict, ...target }, run.id);
      finish(false, notRun(c.call, verdict.reason));
    });
    return "done";
  }
  const waits = verdict.verdict === "stage" ? "stage" : "ask";
  hold(store, { run, callId, tool: spec.name, args: c.call.args, verdict, waits, ...target });
  return waits === "stage" ? "done" : "parked";
}
