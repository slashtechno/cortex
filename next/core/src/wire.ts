// Builds core's modules around a store, a model and a box, and the ticks that keep rows and the box in step. Used by main and tests.
import type { Delta } from "@cortex/shared";
import type { Store } from "./store/index.ts";
import type { ModelProvider } from "./ports/model.ts";
import type { Box } from "./ports/box.ts";
import { createSettings } from "./settings/index.ts";
import { createTasks } from "./tasks/index.ts";
import { createJobs } from "./jobs/index.ts";
import { createRunner, type Runner } from "./runner/index.ts";
import { createLifecycle } from "./lifecycle/index.ts";
import { createProjects } from "./projects/index.ts";
import { builtinTools } from "./tools/index.ts";

export type Core = ReturnType<typeof wireCore>;

export function wireCore(o: { store: Store; model: ModelProvider; box: Box; bootId: string; onDelta: (taskId: string, d: Delta | null) => void; promoteAfterMs?: number; now?: () => number }) {
  const { store, box } = o;
  const settings = createSettings(store);
  let runner: Runner | undefined;
  const tasks = createTasks({ store, onQueued: (run) => runner?.start(run), noticeRunLimit: () => settings.get().jobRunsInARow });
  const jobs = createJobs({ store, box, tasks, limits: () => settings.get(), ...(o.now ? { now: o.now } : {}), ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}) });
  runner = createRunner({
    store,
    model: o.model,
    box,
    tools: builtinTools(),
    bootId: o.bootId,
    onDelta: o.onDelta,
    jobs,
    spawnChild: (parent, c) => tasks.spawnChild(parent, c),
    afterRun: (taskId) => tasks.reportChildren(taskId),
  });
  const r = runner;
  const lifecycle = createLifecycle({ store, box, trashDays: () => settings.get().trashDays, halt: (ids) => r.halt(ids), expire: (id) => void r.expire(id), ...(o.now ? { now: o.now } : {}) });
  const projects = createProjects({ store, box, lifecycle });

  const guard = (fn: () => Promise<unknown>) => {
    let busy = false;
    return async () => {
      if (busy) return;
      busy = true;
      try {
        await fn();
      } catch (e) {
        console.error(`core: ${e instanceof Error ? e.message : e}`);
      } finally {
        busy = false;
      }
    };
  };
  const fast = guard(() => jobs.sync());
  const slow = guard(async () => {
    tasks.reportChildren();
    await lifecycle.reconcile();
    await lifecycle.retention();
  });

  return {
    settings,
    tasks,
    jobs,
    runner: r,
    lifecycle,
    projects,
    /** Takes over unfinished runs, then reports what ended while core was down and converges the box. */
    async boot() {
      r.resume();
      // Every project has its folder and shared/ from the start, Home included.
      for (const p of store.projects()) await box.fs({ op: "mkdir", cwd: ".", path: `projects/${p.slug}/shared` }).catch(() => {});
      await fast();
      await slow();
    },
    /** Job ends every few seconds; children, the reconciler and retention every minute. Returns a stop function. */
    startTicks(fastMs = 3000, slowMs = 60_000) {
      const a = setInterval(fast, fastMs);
      const b = setInterval(slow, slowMs);
      return () => (clearInterval(a), clearInterval(b));
    },
  };
}
