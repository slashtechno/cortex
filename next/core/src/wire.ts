// Builds core's modules around a store, the box and the other ports, and the ticks that keep rows and the box in step. Used by main and tests.
import type { Delta } from "@cortex/shared";
import type { Store, Task } from "./store/index.ts";
import type { ModelFactory } from "./ports/model.ts";
import type { ReviewerFactory } from "./ports/reviewer.ts";
import type { Connections as ConnectionsPort } from "./ports/connections.ts";
import type { Web } from "./ports/web.ts";
import type { Box } from "./ports/box.ts";
import type { UrlGuard } from "./net/ssrf.ts";
import { createSettings } from "./settings/index.ts";
import { createTasks } from "./tasks/index.ts";
import { createJobs } from "./jobs/index.ts";
import { createRunner, type Runner } from "./runner/index.ts";
import { createLifecycle } from "./lifecycle/index.ts";
import { createProjects } from "./projects/index.ts";
import { builtinTools, type ToolSpec } from "./tools/index.ts";
import { createSecrets, openVault } from "./vault/index.ts";
import { createModels } from "./models/index.ts";
import { createConnections } from "./connections/index.ts";

export type Core = ReturnType<typeof wireCore>;

export type WireOptions = {
  store: Store;
  box: Box;
  makeModel: ModelFactory;
  makeReviewer: ReviewerFactory;
  connections: ConnectionsPort;
  web: Web;
  /** Checks connection and fetch addresses; tests allow their loopback servers. */
  guard: UrlGuard;
  vaultPassword: string;
  /** PBKDF2 rounds for a new vault; tests use few. */
  vaultIterations?: number;
  /** Local Ollama addresses the first-run setup offers when one answers. */
  ollamaCandidates?: string[];
  bootId: string;
  onDelta: (taskId: string, d: Delta | null) => void;
  promoteAfterMs?: number;
  now?: () => number;
};

export function wireCore(o: WireOptions) {
  const { store, box } = o;
  const now = o.now ?? Date.now;
  const settings = createSettings(store);
  const vault = openVault(store, o.vaultPassword, o.vaultIterations);
  const secrets = createSecrets({ store, vault });
  const models = createModels({ store, vault, make: o.makeModel, makeReviewer: o.makeReviewer, ollamaCandidates: o.ollamaCandidates ?? [] });
  const connections = createConnections({ store, vault, port: o.connections, guard: o.guard });
  const builtins = builtinTools();
  const toolsFor = (task: Task): Map<string, ToolSpec> => new Map([...builtins, ...connections.toolsFor(task.projectId).map((t) => [t.name, t] as const)]);

  let runner: Runner | undefined;
  const tasks = createTasks({ store, onQueued: (run) => runner?.start(run), noticeRunLimit: () => settings.get().jobRunsInARow });
  const jobs = createJobs({ store, box, tasks, limits: () => settings.get(), now, ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}) });
  runner = createRunner({
    store,
    model: (t) => models.forTask(t),
    background: (t) => models.forBackground(t),
    box,
    toolsFor,
    bootId: o.bootId,
    onDelta: o.onDelta,
    jobs,
    secrets,
    web: o.web,
    reviewer: () => models.reviewer(),
    now,
    spawnChild: (parent, c) => tasks.spawnChild(parent, c),
    afterRun: (taskId) => tasks.reportChildren(taskId),
  });
  const r = runner;
  const lifecycle = createLifecycle({ store, box, trashDays: () => settings.get().trashDays, halt: (ids) => r.halt(ids), expire: (id) => void r.expire(id), now });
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
    vault,
    secrets,
    models,
    connections,
    tasks,
    jobs,
    runner: r,
    lifecycle,
    projects,
    /** Web search's optional key, opened from the home row. */
    searchKey: (): string | null => {
      const k = store.home().searchKey;
      return k ? vault.open(k) : null;
    },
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
