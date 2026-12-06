// Builds core's modules around a store, the box and the other ports, and the ticks that keep rows and the box in step. Used by main and tests.
import type { Delta } from "@cortex/shared";
import type { Store, Task } from "./store/index.ts";
import type { ModelFactory } from "./ports/model.ts";
import type { ReviewerFactory } from "./ports/reviewer.ts";
import type { Connections as ConnectionsPort } from "./ports/connections.ts";
import type { Web } from "./ports/web.ts";
import type { Browser } from "./ports/browser.ts";
import type { Box } from "./ports/box.ts";
import type { UrlGuard } from "./net/ssrf.ts";
import type { Notifier } from "./ports/notifier.ts";
import type { SkillFiles } from "./ports/skills.ts";
import type { Tailnet } from "./ports/tailnet.ts";
import { createApps } from "./apps/index.ts";
import { createAccess } from "./access/index.ts";
import { createPasskeys, createTotp } from "./auth/index.ts";
import { createBackups } from "./lifecycle/backup.ts";
import { storageState } from "./lifecycle/storage.ts";
import { createUpdates } from "./system/updates.ts";
import { aboutState } from "./system/about.ts";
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
import { createNotes } from "./notes/index.ts";
import { createWakes, type SourceRead } from "./wakes/index.ts";
import { createPush } from "./push/index.ts";
import { check } from "./gate/index.ts";
import { folderOf } from "./loop/index.ts";
import { newId, type Wake } from "./store/index.ts";
import type { ToolContext, ToolServices } from "./tools/index.ts";

export type Core = ReturnType<typeof wireCore>;

export type WireOptions = {
  store: Store;
  box: Box;
  makeModel: ModelFactory;
  makeReviewer: ReviewerFactory;
  connections: ConnectionsPort;
  web: Web;
  browser: Browser;
  notifier: Notifier;
  skills: SkillFiles;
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
  /** The wait between asks of a device sign-in; tests skip it. */
  sleep?: (ms: number) => Promise<void>;
  tailnet: Tailnet;
  /** The second sidecar, which serves apps on its own name. */
  appsTailnet?: Tailnet;
  /** The data folder: backups go to its backups/ folder, and the vault key file is read from it. */
  dataDir: string;
  /** Core's copy of the skills, which backups include. */
  skillsDir: string;
  version: string;
  /** The GitHub repository for the release check; null turns it off. */
  repo: string | null;
  /** Where the gateway reaches app ports: `box` in compose, loopback in development. */
  upstreamHost: string;
  /** Hosts Cortex is served at, which an app URL pattern may not match. */
  cortexHosts: string[];
  fetch?: typeof fetch;
};

export function wireCore(o: WireOptions) {
  const { store, box } = o;
  const now = o.now ?? Date.now;
  const settings = createSettings(store);
  const vault = openVault(store, o.vaultPassword, o.vaultIterations);
  const secrets = createSecrets({ store, vault });
  const models = createModels({ store, vault, make: o.makeModel, makeReviewer: o.makeReviewer, ollamaCandidates: o.ollamaCandidates ?? [], hostedWindow: () => settings.get().hostedWindow });
  const connections = createConnections({ store, vault, port: o.connections, guard: o.guard, ...(o.now ? { now: o.now } : {}), ...(o.sleep ? { sleep: o.sleep } : {}) });
  const builtins = builtinTools();
  const toolsFor = (task: Pick<Task, "projectId">): Map<string, ToolSpec> => new Map([...builtins, ...connections.toolsFor(task.projectId).map((t) => [t.name, t] as const)]);
  const notes = createNotes({ store, maxTokens: () => settings.get().memoryTokens });

  let runner: Runner | undefined;
  const tasks = createTasks({ store, onQueued: (run) => runner?.start(run), noticeRunLimit: () => settings.get().jobRunsInARow });
  // A restarted app gets the shell secrets it was started with, each still switched on; the restart is recorded as a use.
  const shellEnv = (names: string[], use: { jobId: string; taskId: string | null }) => {
    const on = names.filter((n) => store.secretByName(n)?.shell);
    if (!on.length) return undefined;
    const s = secrets.forShell(on);
    if (use.taskId) secrets.recordUse(s.ids, { taskId: use.taskId, tool: "app restart", callId: use.jobId });
    return s.env;
  };
  // The apps sidecar serves every app's port, so marking or deleting one rewrites its config.
  let appsChanged = () => {};
  const jobs = createJobs({ store, box, tasks, limits: () => settings.get(), shellEnv, onApps: () => appsChanged(), now, ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}) });

  /** A source's spec and arguments, checked: it must exist in the project and read without asking. */
  const sourceSpec = (projectId: string, src: { tool: string; args: Record<string, unknown> }) => {
    const spec = toolsFor({ projectId }).get(src.tool);
    if (!spec) return `There is no tool named ${src.tool} in this project.`;
    const args = spec.schema.safeParse(src.args);
    if (!args.success) return `The source's arguments do not fit ${src.tool}: ${args.error.issues[0]?.message ?? "invalid"}.`;
    const gate = spec.gate(args.data);
    if (gate !== null && !(gate.kind === "connection" && gate.readOnly && gate.policy !== "deny"))
      return "A watch's source must only read: web_fetch, web_search, or a connection tool that declares it only reads.";
    return { spec, args: args.data };
  };

  const modelFor = (projectId: string) => {
    const p = store.project(projectId);
    const ref = p?.model && store.provider(p.model.providerId) ? p.model : models.choices().default;
    return { providerId: ref?.providerId ?? null, model: ref?.model ?? "" };
  };

  // Services reach wakes through a closure: the wake tool's service exists before the wakes module is built.
  let wakesRef: ReturnType<typeof createWakes> | undefined;
  const services: ToolServices = { notes, wakes: { create: (i, by) => wakesRef!.create(i, by) }, skills: o.skills, store };
  const toolContext = (task: Task, callId: string, signal: AbortSignal): ToolContext => ({
    box,
    task,
    cwd: folderOf(task),
    owner: { projectId: task.projectId, taskId: task.id },
    callId,
    executionId: newId("x"),
    signal,
    onOutput: () => {},
    jobs,
    spawnChild: () => {
      throw new Error("A watch's source cannot start tasks.");
    },
    secrets,
    web: o.web,
    browser: o.browser,
    services,
  });

  /** A watch's read runs through the gate as an unattended read in Strict, so anything that would ask is refused, never staged. */
  async function readSource(w: Wake, signal: AbortSignal): Promise<SourceRead> {
    const s = w.source!;
    const found = sourceSpec(w.projectId, s);
    if (typeof found === "string") throw new Error(found);
    const verdict = await check(found.spec.gate(found.args), { tool: s.tool, mode: "strict", attended: false, rules: store.rules(), reviewer: () => null, signal });
    if (verdict.verdict !== "run") throw new Error(`The source would need approval (${verdict.reason}), so it cannot be watched.`);
    const updates = store.updatesTask();
    const project = store.project(w.projectId)!;
    const r = await found.spec.run(found.args, toolContext({ ...updates, projectId: project.id, projectSlug: project.slug }, `wake:${w.id}`, signal));
    return { ok: r.ok, output: r.output, skipLines: s.tool === "web_fetch" ? 2 : 0 };
  }

  const wakes = createWakes({
    store,
    tasks,
    now,
    timeZone: () => settings.timeZone(),
    quiet: () => settings.isQuiet(now()),
    readSource,
    checkSource: (projectId, s) => {
      const r = sourceSpec(projectId, s);
      return typeof r === "string" ? r : null;
    },
    notice: async (r) => {
      const { provider, model } = models.forBackground(store.updatesTask());
      return provider.object({ model, ...r });
    },
    modelFor,
    watchItems: () => settings.get().watchItems,
  });
  wakesRef = wakes;
  const push = createPush({ store, vault, notifier: o.notifier, guard: o.guard, isQuiet: (at) => settings.isQuiet(at), now });
  const stopPush = push.listen();

  runner = createRunner({
    store,
    model: (t) => models.forTask(t),
    background: (t) => models.forBackground(t),
    contextWindow: (t) => models.contextWindow(t),
    vision: (t) => models.vision(t),
    limits: () => settings.get(),
    box,
    toolsFor,
    bootId: o.bootId,
    onDelta: o.onDelta,
    jobs,
    secrets,
    web: o.web,
    browser: o.browser,
    reviewer: () => models.reviewer(),
    now,
    spawnChild: (parent, c) => tasks.spawnChild(parent, c),
    afterRun: (taskId) => tasks.reportChildren(taskId),
    services,
    prefix: async (task) => ({ notes: notes.render(task.projectId, await models.contextWindow(task)), skills: await o.skills.list() }),
  });
  const r = runner;
  const totp = createTotp({ store, vault, now });
  const passkeys = createPasskeys({ store, now });
  const access = createAccess({ store, tailnet: o.tailnet, ...(o.appsTailnet ? { appsTailnet: o.appsTailnet } : {}), cortexHosts: () => o.cortexHosts, now });
  appsChanged = () => void access.serveApps();
  const apps = createApps({
    store,
    box,
    upstreamHost: o.upstreamHost,
    sessionDays: () => settings.get().sessionDays,
    pattern: () => access.pattern(),
    tailnet: () => access.tailnetHosts(),
    now,
  });
  const backups = createBackups({
    snapshot: store.snapshotTo,
    archive: () => box.archive(),
    dataDir: o.dataDir,
    skillsDir: o.skillsDir,
    version: o.version,
    store,
    now,
    keepNightly: () => settings.get().backupsKept,
  });
  const updates = createUpdates({ store, version: o.version, repo: o.repo, now, ...(o.fetch ? { fetch: o.fetch } : {}) });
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
    await jobs.expire();
    await lifecycle.reconcile();
    await lifecycle.retention();
    await push.tick();
    // Keeps the sidecar's name current, which the host check accepts.
    await access.refresh();
  });
  const wakeTick = guard(() => wakes.tick());
  // Hourly: the nightly backup (once a day by its last time) and the daily release check.
  const daily = guard(async () => {
    store.sweepAppSessions();
    await backups.nightly().catch((e) => console.error(`core: nightly backup failed: ${e instanceof Error ? e.message : e}`));
    await updates.tick().catch((e) => console.warn(`core: release check failed: ${e instanceof Error ? e.message : e}`));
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
    notes,
    wakes,
    push,
    totp,
    passkeys,
    access,
    apps,
    backups,
    updates,
    storage: storageState({ store, box, backups, trashDays: () => settings.get().trashDays }),
    about: aboutState({ store, box, models, access, updates, dataDir: o.dataDir, version: o.version }),
    services,
    skills: o.skills,
    modelFor,
    /** Web search's optional key, opened from the home row. */
    searchKey: (): string | null => {
      const k = store.home().searchKey;
      return k ? vault.open(k) : null;
    },
    /** Takes over unfinished runs, then reports what ended while core was down and converges the box. */
    async boot() {
      r.resume();
      await access.boot();
      // Every project has its folder and shared/ from the start, Home included.
      for (const p of store.projects()) await box.fs({ op: "mkdir", cwd: ".", path: `projects/${p.slug}/shared` }).catch(() => {});
      await fast();
      await slow();
    },
    /** Job ends and app restarts every few seconds, wakes every ten; children, app expiry, the reconciler, retention and the end of quiet hours every minute; backups and the release check hourly. Returns a stop function. */
    startTicks(fastMs = 3000, slowMs = 60_000, wakeMs = 10_000, dailyMs = 3_600_000) {
      const a = setInterval(fast, fastMs);
      const b = setInterval(slow, slowMs);
      const c = setInterval(wakeTick, wakeMs);
      const d = setInterval(daily, dailyMs);
      const first = setTimeout(daily, 60_000);
      return () => (clearInterval(a), clearInterval(b), clearInterval(c), clearInterval(d), clearTimeout(first), stopPush());
    },
  };
}
