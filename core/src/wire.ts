// Builds core's modules around a store, the box and the other ports, and the ticks that keep rows and the box in step. Used by main and tests.
import { APPS, TASKS, projectFolder, HOUR_MS, type Delta } from "@cortex/shared";
import type { Store, Task } from "./store/index.ts";
import type { ModelFactory } from "./ports/model.ts";
import type { ReviewerFactory } from "./ports/reviewer.ts";
import { kindOf, type Connections as ConnectionsPort } from "./ports/connections.ts";
import type { Web } from "./ports/web.ts";
import type { Browser } from "./ports/browser.ts";
import { createBrowserLive } from "./browser/live.ts";
import type { Box } from "./ports/box.ts";
import type { UrlGuard } from "./net/ssrf.ts";
import type { Notifier } from "./ports/notifier.ts";
import type { SkillFiles } from "./ports/skills.ts";
import { createBuiltinSkills } from "./skills/builtin.ts";
import { createSkillSuggestions } from "./skills/index.ts";
import type { Tailnet } from "./ports/tailnet.ts";
import { createApps, type Site } from "./apps/index.ts";
import { createAppGate } from "./apps/gate.ts";
import { createAccess } from "./access/index.ts";
import { createPasskeys, createTotp } from "./auth/index.ts";
import { createBackups } from "./lifecycle/backup.ts";
import { storageState } from "./lifecycle/storage.ts";
import { aboutState } from "./system/about.ts";
import { createSettings } from "./settings/index.ts";
import { createTasks } from "./tasks/index.ts";
import { createJobs } from "./jobs/index.ts";
import { createRunner, type Runner } from "./runner/index.ts";
import { createLifecycle } from "./lifecycle/index.ts";
import { createProjects } from "./projects/index.ts";
import { createWebSearch } from "./models/webSearch.ts";
import { builtinTools, type ToolSpec } from "./tools/index.ts";
import { createVariables, type Vault } from "./vault/index.ts";
import { RETRY, type RetryPolicy } from "./loop/retry.ts";
import { createModels, LIST_MS, RETRY_MS } from "./models/index.ts";
import { createConnections } from "./connections/index.ts";
import { createLink } from "./link/index.ts";
import { createUserBrowser, type MakeUserBrowser } from "./userBrowser/index.ts";
import { createMemories } from "./memories/index.ts";
import { createSearch } from "./search/index.ts";
import { createMeaning } from "./search/meaning.ts";
import { createSchedules } from "./schedules/index.ts";
import { createTitler } from "./tasks/title.ts";
import { createPush } from "./push/index.ts";
import { createSources } from "./sources/index.ts";
import { resultLimit } from "./loop/cap.ts";
import { UNCATEGORIZED } from "./store/index.ts";
import type { ToolServices } from "./tools/index.ts";

export type Core = ReturnType<typeof wireCore>;

export type WireOptions = {
  store: Store;
  box: Box;
  makeModel: ModelFactory;
  makeReviewer: ReviewerFactory;
  connections: ConnectionsPort;
  web: Web;
  browser: Browser;
  /** Builds the browser port over the user's own browser. */
  makeUserBrowser: MakeUserBrowser;
  notifier: Notifier;
  skills: SkillFiles;
  /** Checks connection and fetch addresses; tests allow their loopback servers. */
  guard: UrlGuard;
  /** The vault, opened with the secrets key (vault/index.ts, resolveKey). */
  vault: Vault;
  /** Local Ollama addresses the first-run setup offers when one answers. */
  ollamaCandidates: string[];
  onDelta: (taskId: string, d: Delta | null) => void;
  promoteAfterMs?: number;
  now?: () => number;
  /** The wait between asks of a device sign-in; tests skip it. */
  sleep?: (ms: number) => Promise<void>;
  /** How a failed model request is tried again; tests shorten it. */
  retry?: RetryPolicy;
  /** How long a task waits for the user's browser before its first page there; tests shorten it. */
  browserGraceMs?: number;
  tailnet: Tailnet;
  /** The data folder: backups go to its backups/ folder, and the vault key file is read from it. */
  dataDir: string;
  /** Core's copy of the skills, which backups include. */
  skillsDir: string;
  version: string;
  /** CORTEX_URL's addresses, each with the template its apps open under. */
  sites?: Site[];
};

// How often the ticks run: job ends and indexing soon after they happen, schedules within their minute, upkeep each minute.
const FAST_MS = 3000;
const SCHEDULE_MS = 10_000;
const SLOW_MS = 60_000;

export function wireCore(o: WireOptions) {
  const { store, box, vault } = o;
  const now = o.now ?? Date.now;
  const settings = createSettings(store);
  const variables = createVariables({ store, vault });
  const models = createModels({
    store,
    vault,
    make: o.makeModel,
    makeReviewer: o.makeReviewer,
    ollamaCandidates: o.ollamaCandidates,
    hostedWindow: () => settings.get().hostedWindow,
    listMs: LIST_MS,
  });
  const link = createLink({
    known: (id) => connections.isBrowser(id),
    added: (name, label) => connections.addBrowser(name, label),
    changed: (id) => store.changed("connection", id),
  });
  const stopForget = store.onChanged((resource, id) => resource === "connection" && !store.connection(id) && link.forget(id));
  const connections: ReturnType<typeof createConnections> = createConnections({
    store,
    vault,
    port: o.connections,
    guard: o.guard,
    callMs: () => settings.get().connectionMinutes * 60_000,
    linked: (id) => ({ ...link.state(id), sites: userBrowser.sites(id) }),
    now,
    sleep: o.sleep,
  });
  const access = createAccess({ store, tailnet: o.tailnet, sites: o.sites ?? [] });
  const apps = createApps({ store, box, sites: o.sites ?? [], tailnet: () => access.tailnetHosts() });
  const userBrowser = createUserBrowser({
    store,
    link,
    allowed: (actionId) => void runner.decide(actionId, "approve"),
    make: o.makeUserBrowser,
    // A site has no port, so an app's name counts on every port Cortex could serve it at.
    ours: (host) =>
      host === access.tailnetHost() || (o.sites ?? []).some((s) => s.url.hostname === host || [s.url.port, s.apps?.port].some((port) => !!apps.at(port ? `${host}:${port}` : host))) || !!apps.at(host),
    idleMs: () => settings.get().browserIdleMinutes * 60_000,
    graceMs: o.browserGraceMs,
  });
  const builtins = builtinTools(box.root);
  const webSearch = createWebSearch({ store, vault });
  const projectTools = (projectId: string): Map<string, ToolSpec> =>
    new Map([...[...builtins].filter(([name]) => name !== "web_search" || webSearch.on()), ...connections.toolsFor(projectId).map((t) => [t.name, t] as const)]);
  const toolsFor = (task: Pick<Task, "id" | "projectId">) => userBrowser.withBrowser(task.id, projectTools(task.projectId));
  const memories = createMemories({ store, maxTokens: () => settings.get().memoryTokens });

  const tasks = createTasks({ store, onQueued: (run) => runner.start(run), maxHops: () => settings.get().taskMessages });
  const jobs = createJobs({ store, box, tasks, limits: () => settings.get(), shellEnv: variables.env, now, ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}) });

  const modelFor = (projectId: string) => {
    const p = store.project(projectId);
    const ref = p?.model && store.provider(p.model.providerId) ? p.model : models.choices().default;
    return { providerId: ref?.providerId ?? null, model: ref?.model ?? "" };
  };

  // A browser step waiting on the user, a hand-over or an approval, keeps its browser and sign-ins open however long it waits.
  const live = createBrowserLive({ browser: o.browser, waiting: (task) => store.pendingActions(task).some((a) => a.tool === "browser"), idleMs: () => settings.get().browserIdleMinutes * 60_000 });
  const meaning = createMeaning({ store, embedder: () => models.embedder(), idle: () => runner.quiet(), waitMs: LIST_MS, retryMs: RETRY_MS });
  const search = createSearch({ store, meaning });
  const skillSuggestions = createSkillSuggestions({ store, files: o.skills });
  const builtinSkills = createBuiltinSkills({ store, files: o.skills });
  const sources = createSources({
    store,
    ports: { box, jobs, web: o.web, browser: o.browser, limits: () => settings.get() },
    services: () => services,
    tools: projectTools,
    modelFor,
    window: (projectId) => models.backgroundWindow(modelFor(projectId)),
  });
  const schedules = createSchedules({
    store,
    tasks,
    now,
    timeZone: () => settings.timeZone(),
    limits: () => settings.get(),
    readSource: sources.read,
    checkSource: sources.check,
    notice: (w, r) => models.object(modelFor(w.projectId), r),
    modelFor,
  });
  const services: ToolServices = {
    browser: live,
    memories,
    schedules,
    skills: skillSuggestions,
    search,
    tasks,
  };

  const push = createPush({ store, vault, notifier: o.notifier, now });
  const stopPush = push.listen();

  const titler = createTitler({
    store,
    limit: async (taskId) => resultLimit(await models.backgroundWindow(store.task(taskId) ?? modelFor(UNCATEGORIZED)), settings.get()),
    object: (taskId, r) => models.object(store.task(taskId) ?? modelFor(UNCATEGORIZED), r),
  });

  const runner: Runner = createRunner({
    store,
    model: (t) => models.forTask(t),
    background: (t) => models.forBackground(t),
    contextWindow: (t) => models.contextWindow(t),
    backgroundWindow: (t) => models.backgroundWindow(t),
    vision: (t) => models.vision(t),
    limits: () => settings.get(),
    box,
    toolsFor,
    onDelta: o.onDelta,
    jobs,
    web: o.web,
    browser: o.browser,
    reviewer: () => models.reviewer(),
    now,
    spawnChild: (parent, c) => tasks.spawnChild(parent, c),
    steerChild: (parent, c) => {
      if ("prompt" in c) return tasks.continueChild(parent, c.task, c.prompt, c.callId);
      const child = tasks.ownChild(parent, c.task);
      if (!child) return { ok: false, output: `NOT STOPPED: ${c.task} is not a child task of this one.` };
      if (!store.liveRun(child.id)) return { ok: false, output: `"${child.title}" is not running.` };
      runner.stop(child.id);
      return { ok: true, task: child };
    },
    afterRun: (taskId) => {
      tasks.reportChildren(taskId);
      void titler(taskId);
    },
    services,
    clock: schedules.clock,
    retry: o.retry ?? RETRY,
    prefix: async (task) => ({
      memories: memories.render(task.projectId),
      skills: await builtinSkills.forTasks(),
      project: task.projectId === UNCATEGORIZED ? undefined : store.project(task.projectId)?.name,
      browser: userBrowser.chosen(task.id),
      variables: variables.names(task.projectId),
    }),
  });
  const totp = createTotp({ store, vault, now });
  const passkeys = createPasskeys({ store, now });
  const backups = createBackups({
    archive: () => box.archive(),
    dataDir: o.dataDir,
    skillsDir: o.skillsDir,
    version: o.version,
    store,
    now,
  });
  const lifecycle = createLifecycle({
    store,
    box,
    trashDays: () => settings.get().trashDays,
    runDays: () => settings.get().runDays,
    halt: (ids) => runner.halt(ids),
    forget: (ids) => {
      for (const id of ids) live.forget(id);
      void push.forget(ids).catch(logError);
    },
    now,
  });
  const projects = createProjects({ store, box });

  const logError = (e: unknown) => console.error(`core: ${e instanceof Error ? e.message : e}`);
  const guard = (fn: () => Promise<unknown>) => {
    let busy = false;
    return async () => {
      if (busy) return;
      busy = true;
      try {
        await fn();
      } catch (e) {
        logError(e);
      } finally {
        busy = false;
      }
    };
  };
  const fast = guard(() => jobs.sync());
  const slow = guard(async () => {
    tasks.reportChildren();
    // Keeps the sidecar's name current, which the host check accepts; before the steps a box that is away stops.
    await access.refresh();
    await lifecycle.reconcile();
    await lifecycle.retention();
  });
  // Not guarded: a slow source must not hold back the others; each schedule guards its own run.
  const scheduleTick = () => void schedules.tick().catch(logError);
  const indexTick = guard(() => meaning.index());
  // Hourly: the nightly backup (once a day by its last time).
  const daily = guard(async () => {
    await backups.nightly().catch((e) => console.error(`core: nightly backup failed: ${e instanceof Error ? e.message : e}`));
  });

  return {
    settings,
    vault,
    variables,
    models,
    connections,
    link,
    tasks,
    jobs,
    runner,
    lifecycle,
    projects,
    memories,
    search,
    meaning,
    schedules,
    push,
    totp,
    passkeys,
    access,
    apps,
    gate: createAppGate({
      // From the vault's key, so app sign-ins outlive a restart, and a backup without the key cannot forge them.
      key: vault.subkey("cortex app gate"),
      alive: (id) => store.deviceById(id) !== null,
      days: () => settings.get().sessionDays,
      now,
    }),
    backups,
    storage: storageState({ store, box, backups, trashDays: () => settings.get().trashDays }),
    about: aboutState({ lastBackupAt: backups.lastAt, box, models, access, dataDir: o.dataDir, version: o.version }),
    services,
    live: { ...live, connect: ((task, send, id?: string) => (userBrowser.chosen(task) ? userBrowser : live).connect(task, send, id)) satisfies typeof live.connect },
    skills: o.skills,
    skillSuggestions,
    builtinSkills,
    modelFor,
    webSearch,
    /** Goes on with unfinished runs; before the server listens, so none of them can be one a request just started. */
    async resume() {
      // First, since a run may read one.
      await builtinSkills.ship().catch(logError);
      runner.resume();
    },
    /** Reports what ended while core was down and converges the box; the server need not wait for it. */
    async boot() {
      // Mail and calendar tools are Cortex's own, so a new version may have changed them. Not awaited: a server may be slow or away.
      for (const c of store.connections()) if (["mail", "calendar"].includes(kindOf(c.url))) void connections.refresh(c.id).catch(logError);
      await access.boot();
      // Every project has its folder and shared/ from the start, Uncategorized included.
      for (const p of store.projects()) await box.fs({ op: "mkdir", cwd: ".", path: `${projectFolder(p.slug)}/shared` }).catch(() => {});
      for (const path of [TASKS, APPS]) await box.fs({ op: "mkdir", cwd: ".", path }).catch(() => {});
      await fast();
      await slow();
    },
    /** Job ends, app restarts and chat indexing every few seconds, schedules every ten; children, the reconciler and retention every minute; backups hourly, first a minute after start. Returns a stop function. */
    startTicks() {
      const a = setInterval(fast, FAST_MS);
      const b = setInterval(slow, SLOW_MS);
      const c = setInterval(scheduleTick, SCHEDULE_MS);
      const d = setInterval(daily, HOUR_MS);
      const e = setInterval(indexTick, FAST_MS);
      const first = setTimeout(daily, SLOW_MS);
      return () => (clearInterval(a), clearInterval(b), clearInterval(c), clearInterval(d), clearInterval(e), clearTimeout(first), stopPush(), stopForget(), userBrowser.stop(), link.stop());
    },
  };
}
