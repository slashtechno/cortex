// What a watch reads: whether a source may be stored, and its read, run through the gate with no task of its own.
import type { ScheduleSource, Settings } from "@cortex/shared";
import { check } from "../gate/index.ts";
import { resultLimit } from "../loop/cap.ts";
import { toolContext, type ToolPorts } from "../loop/index.ts";
import type { SourceRead } from "../schedules/index.ts";
import { newId, type Schedule, type Store, type Task } from "../store/index.ts";
import type { ToolServices, ToolSpec } from "../tools/index.ts";
import { FETCH_HEAD_LINES, webFetch } from "../tools/web.ts";

const noTasks = () => {
  throw new Error("A watch's source cannot start tasks.");
};

export function createSources(o: {
  store: Store;
  ports: Omit<ToolPorts, "services" | "limits"> & { limits: () => Settings };
  /** Read at each use: the services include the schedules these sources belong to. */
  services: () => ToolServices;
  tools: (projectId: string) => Map<string, ToolSpec>;
  modelFor: (projectId: string) => Pick<Task, "providerId" | "model">;
  /** The window in tokens of the background model that judges what a project's watches read. */
  window: (projectId: string) => Promise<number>;
}) {
  const { store, ports } = o;
  const at = { task: { id: "" }, browser: ports.browser };

  /** A source's tool and arguments, or why it cannot be one: it must exist in the project and read without asking. */
  function resolve(projectId: string, src: ScheduleSource) {
    const spec = o.tools(projectId).get(src.tool);
    if (!spec) {
      const down = store.connections().find((c) => c.status !== "ready" && src.tool.startsWith(`mcp__${c.name}__`));
      return down
        ? `The connection ${down.name} is not connected (${down.status === "needs_auth" ? "it needs signing in again" : (down.error ?? down.status)}). Fix it in Settings, Connections.`
        : `There is no tool named ${src.tool} in this project.`;
    }
    const args = spec.schema.safeParse(src.args);
    if (!args.success) return `The source's arguments do not fit ${src.tool}: ${args.error.issues[0]?.message ?? "invalid"}.`;
    const gate = spec.gate(args.data, at);
    if (gate !== null && !(gate.kind === "connection" && gate.readOnly && gate.policy !== "deny"))
      return "A watch's source must only read: web_fetch, web_search, or a connection tool that declares it only reads.";
    return { spec, args: args.data, gate };
  }

  return {
    /** Why a source cannot be stored, or null. */
    check(projectId: string, src: ScheduleSource): string | null {
      const r = resolve(projectId, src);
      return typeof r === "string" ? r : null;
    },

    /** Reads as an unattended task in Strict would, so anything that would ask is refused, never staged. */
    async read(w: Schedule, signal: AbortSignal): Promise<SourceRead> {
      const found = resolve(w.projectId, w.source!);
      if (typeof found === "string") throw new Error(found);
      const { spec, args, gate } = found;
      const limits = ports.limits();
      const verdict = await check(gate, {
        tool: spec.name,
        mode: "strict",
        attended: false,
        rules: store.rules(),
        reviewer: () => null,
        signal,
        reviewMs: limits.reviewerSeconds * 1000,
      });
      if (verdict.verdict !== "run") throw new Error(`The source would need approval (${verdict.reason}), so it cannot be watched.`);
      // Capped like a tool result for the background model, which reads it in the noticing pass.
      const limit = resultLimit(await o.window(w.projectId), limits);
      // No task exists until something surfaces, so the schedule stands in, in its project.
      const task: Task = {
        id: w.id,
        projectId: w.projectId,
        projectSlug: store.project(w.projectId)!.slug,
        kind: "scheduled",
        parentId: null,
        scheduleId: w.id,
        browser: w.browser,
        title: w.title,
        ...o.modelFor(w.projectId),
        mode: "strict",
        seq: 0,
        epoch: 0,
      };
      const r = await spec.run(
        args,
        toolContext({ ...ports, services: o.services() }, task, {
          callId: `schedule:${w.id}`,
          executionId: newId("x"),
          resultChars: limit,
          signal,
          onOutput: () => {},
          spawnChild: noTasks,
          steerChild: noTasks,
        }),
      );
      return { ok: r.ok, output: r.output.slice(0, limit), skipLines: spec.name === webFetch.name ? FETCH_HEAD_LINES : 0, ...(r.items ? { items: r.items } : {}) };
    },
  };
}
