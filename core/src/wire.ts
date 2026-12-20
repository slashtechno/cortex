// Builds core's modules around a store, the box and the other ports, and the ticks that keep rows and the box in step. Used by main and tests.
import { hkdfSync } from "node:crypto";
import { HOUR_MS, type Delta } from "@cortex/shared";
import type { Store, Task } from "./store/index.ts";
import type { ModelFactory } from "./ports/model.ts";
import type { ReviewerFactory } from "./ports/reviewer.ts";
import type { Connections as ConnectionsPort } from "./ports/connections.ts";
import type { Web } from "./ports/web.ts";
import type { Browser } from "./ports/browser.ts";
import { createBrowserLive } from "./browser/live.ts";
import type { Box } from "./ports/box.ts";
import type { UrlGuard } from "./net/ssrf.ts";
import type { Notifier } from "./ports/notifier.ts";
import type { SkillFiles } from "./ports/skills.ts";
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
import { builtinTools, type ToolSpec } from "./tools/index.ts";
import { FETCH_HEAD_LINES, webFetch } from "./tools/web.ts";
import { createSecrets, openVault } from "./vault/index.ts";
import { createModels, LIST_MS, RETRY_MS } from "./models/index.ts";
import { createConnections } from "./connections/index.ts";
import { createNotes } from "./notes/index.ts";
import { createSearch } from "./search/index.ts";
import { createMeaning } from "./search/meaning.ts";
import { createSchedules, type SourceRead } from "./schedules/index.ts";
import { clockText } from "./schedules/timing.ts";
import { createTitler } from "./tasks/title.ts";
import { createPush } from "./push/index.ts";
import { check } from "./gate/index.ts";
import { toolContext } from "./loop/index.ts";
import { resultLimit } from "./loop/cap.ts";
import { HOME_PROJECT, newId, type Schedule } from "./store/index.ts";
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
  notifier: Notifier;
  skills: SkillFiles;
  /** Checks connection and fetch addresses; tests allow their loopback servers. */
  guard: UrlGuard;
  vaultPassword: string;
  /** PBKDF2 rounds for a new vault; tests use few. */
  vaultIterations?: number;
  /** Local Ollama addresses the first-run setup offers when one answers. */
  ollamaCandidates: string[];
  bootId: string;
  onDelta: (taskId: string, d: Delta | null) => void;
  promoteAfterMs?: number;
  now?: () => number;
  /** The wait between asks of a device sign-in; tests skip it. */
  sleep?: (ms: number) => Promise<void>;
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
  const { store, box } = o;
  const now = o.now ?? Date.now;
  const settings = createSettings(store);
  // The time now for the model, on the user's clock: the same zone every other time in the app is shown in.
  const clockNow = () => clockText(now(), settings.timeZone());
  const vault = openVault(store, o.vaultPassword, o.vaultIterations);
  const secrets = createSecrets({ store, vault });
  const models = createModels({
    store,
    vault,
    make: o.makeModel,
    makeReviewer: o.makeReviewer,
    ollamaCandidates: o.ollamaCandidates,
    hostedWindow: () => settings.get().hostedWindow,
    listMs: LIST_MS,
  });
  const connections = createConnections({ store, vault, port: o.connections, guard: o.guard, ...(o.now ? { now: o.now } : {}), ...(o.sleep ? { sleep: o.sleep } : {}) });
  const builtins = builtinTools();
  const toolsFor = (task: Pick<Task, "projectId">): Map<string, ToolSpec> => new Map([...builtins, ...connections.toolsFor(task.projectId).map((t) => [t.name, t] as const)]);
  const notes = createNotes({ store, maxTokens: () => settings.get().memoryTokens });

  let runner: Runner | undefined;
  const tasks = createTasks({ store, onQueued: (run) => runner?.start(run), noticeRunLimit: () => settings.get().jobRunsInARow });
  // A restarted app gets the secrets it was started with that still exist; the restart is recorded as a use.
  const shellEnv = (names: string[], use: { jobId: string; taskId: string | null }) => {
    const on = names.filter((n) => store.secretByName(n));
    if (!on.length) return undefined;
    const s = secrets.forShell(on);
    if (use.taskId) secrets.recordUse(s.ids, { taskId: use.taskId, tool: "app restart", callId: use.jobId });
    return s.env;
  };
  const jobs = createJobs({ store, box, tasks, limits: () => settings.get(), shellEnv, now, ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}) });

  /** A source's spec and arguments, checked: it must exist in the project and read without asking. */
  const sourceSpec = (projectId: string, src: { tool: string; args: Record<string, unknown> }) => {
    const spec = toolsFor({ projectId }).get(src.tool);
    if (!spec) {
      const down = store.connections().find((c) => c.status !== "ready" && src.tool.startsWith(`mcp__${c.name}__`));
      return down
        ? `The connection ${down.name} is not connected (${down.status === "needs_auth" ? "it needs signing in again" : (down.error ?? down.status)}). Fix it in Settings, Connections.`
        : `There is no tool named ${src.tool} in this project.`;
    }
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

  // Services reach schedules through a closure: the schedule tool's service exists before the schedules module is built.
  let schedulesRef: ReturnType<typeof createSchedules> | undefined;
  // A browser step waiting on the user, a hand-over or an approval, keeps its browser and sign-ins open however long it waits.
  const live = createBrowserLive({ browser: o.browser, waiting: (task) => store.pendingActions(task).some((a) => a.tool === "browser"), idleMs: () => settings.get().browserIdleMinutes * 60_000 });
  const meaning = createMeaning({ store, embedder: () => models.embedder(), idle: () => runner!.quiet(), waitMs: LIST_MS, retryMs: RETRY_MS });
  const search = createSearch({ store, meaning });
  const skillSuggestions = createSkillSuggestions({ store, files: o.skills });
  const services: ToolServices = {
    browser: live,
    notes,
    schedules: { create: (i, by) => schedulesRef!.create(i, by), check: (i) => schedulesRef!.check(i), clock: (at) => schedulesRef!.clock(at) },
    skills: skillSuggestions,
    search,
    tasks: { message: (from, to, text) => tasks.message(from, to, text) },
  };

  /** The task a watch's read runs as: no task exists until something surfaces, so the schedule stands in, in its project. */
  const sourceTask = (w: Schedule): Omit<Task, "projectSlug"> => ({
    id: w.id,
    projectId: w.projectId,
    kind: "scheduled",
    parentId: null,
    scheduleId: w.id,
    title: w.title,
    ...modelFor(w.projectId),
    mode: "strict",
    seq: 0,
    epoch: 0,
  });

  /** A watch's read runs through the gate as an unattended read in Strict, so anything that would ask is refused, never staged. */
  async function readSource(w: Schedule, signal: AbortSignal): Promise<SourceRead> {
    const s = w.source!;
    const found = sourceSpec(w.projectId, s);
    if (typeof found === "string") throw new Error(found);
    const verdict = await check(found.spec.gate(found.args), {
      tool: s.tool,
      mode: "strict",
      attended: false,
      rules: store.rules(),
      reviewer: () => null,
      signal,
      reviewMs: settings.get().reviewerSeconds * 1000,
    });
    if (verdict.verdict !== "run") throw new Error(`The source would need approval (${verdict.reason}), so it cannot be watched.`);
    const project = store.project(w.projectId)!;
    // Capped like a tool result for the background model, which reads it in the noticing pass.
    const limit = resultLimit(await models.backgroundWindow(modelFor(w.projectId)), settings.get());
    const r = await found.spec.run(
      found.args,
      toolContext(
        { box, jobs, secrets, web: o.web, browser: o.browser, services, limits: () => settings.get() },
        { ...sourceTask(w), projectId: project.id, projectSlug: project.slug },
        {
          callId: `schedule:${w.id}`,
          executionId: newId("x"),
          resultChars: limit,
          signal,
          onOutput: () => {},
          spawnChild: () => {
            throw new Error("A watch's source cannot start tasks.");
          },
          steerChild: () => {
            throw new Error("A watch's source cannot start tasks.");
          },
        },
      ),
    );
    return { ok: r.ok, output: r.output.slice(0, limit), skipLines: s.tool === webFetch.name ? FETCH_HEAD_LINES : 0, ...(r.items ? { items: r.items } : {}) };
  }

  const schedules = createSchedules({
    store,
    tasks,
    now,
    timeZone: () => settings.timeZone(),
    limits: () => settings.get(),
    readSource,
    checkSource: (projectId, s) => {
      const r = sourceSpec(projectId, s);
      return typeof r === "string" ? r : null;
    },
    notice: (w, r) => models.object(modelFor(w.projectId), r),
    modelFor,
  });
  schedulesRef = schedules;
  const push = createPush({ store, vault, notifier: o.notifier, now });
  const stopPush = push.listen();

  const titler = createTitler({
    store,
    limit: async (taskId) => resultLimit(await models.backgroundWindow(store.task(taskId) ?? modelFor(HOME_PROJECT)), settings.get()),
    object: (taskId, r) => models.object(store.task(taskId) ?? modelFor(HOME_PROJECT), r),
  });

  runner = createRunner({
    store,
    model: (t) => models.forTask(t),
    background: (t) => models.forBackground(t),
    contextWindow: (t) => models.contextWindow(t),
    backgroundWindow: (t) => models.backgroundWindow(t),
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
    steerChild: (parent, c) => {
      if ("prompt" in c) return tasks.continueChild(parent, c.task, c.prompt, c.callId);
      const child = tasks.ownChild(parent, c.task);
      if (!child) return { ok: false, output: `NOT STOPPED: ${c.task} is not a child task of this one.` };
      if (!store.liveRun(child.id)) return { ok: false, output: `"${child.title}" is not running.` };
      runner?.stop(child.id);
      return { ok: true, task: child };
    },
    afterRun: (taskId) => {
      tasks.reportChildren(taskId);
      void titler(taskId);
    },
    services,
    clockNow,
    prefix: async (task) => ({
      notes: notes.render(task.projectId),
      skills: await o.skills.list(),
      project: store.project(task.projectId)?.name,
    }),
  });
  const r = runner;
  const totp = createTotp({ store, vault, now });
  const passkeys = createPasskeys({ store, now });
  const access = createAccess({ store, tailnet: o.tailnet, sites: o.sites ?? [] });
  const apps = createApps({
    store,
    box,
    sites: o.sites ?? [],
    tailnet: () => access.tailnetHosts(),
  });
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
    halt: (ids) => r.halt(ids),
    expire: (id) => void r.expire(id),
    now,
  });
  const projects = createProjects({ store, box, lifecycle });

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
    await lifecycle.reconcile();
    await lifecycle.retention();
    // Keeps the sidecar's name current, which the host check accepts.
    await access.refresh();
  });
  // Not guarded: a slow watch must not hold back the others; each schedule guards its own run.
  const scheduleTick = () => void schedules.tick().catch(logError);
  const indexTick = guard(() => meaning.index());
  // Hourly: the nightly backup (once a day by its last time).
  const daily = guard(async () => {
    await backups.nightly().catch((e) => console.error(`core: nightly backup failed: ${e instanceof Error ? e.message : e}`));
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
    search,
    meaning,
    schedules,
    push,
    totp,
    passkeys,
    access,
    apps,
    gate: createAppGate({
      // From the vault key, so app sign-ins outlive a restart without a key of their own.
      key: Buffer.from(hkdfSync("sha256", o.vaultPassword, "", "cortex app gate", 32)),
      alive: (id) => store.deviceById(id) !== null,
      days: () => settings.get().sessionDays,
      now,
    }),
    backups,
    storage: storageState({ store, box, backups, trashDays: () => settings.get().trashDays }),
    about: aboutState({ store, box, models, access, dataDir: o.dataDir, version: o.version }),
    services,
    live,
    skills: o.skills,
    skillSuggestions,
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
    /** Job ends, app restarts and chat indexing every few seconds, schedules every ten; children, app expiry, the reconciler and retention every minute; backups hourly, first a minute after start. Returns a stop function. */
    startTicks() {
      const a = setInterval(fast, FAST_MS);
      const b = setInterval(slow, SLOW_MS);
      const c = setInterval(scheduleTick, SCHEDULE_MS);
      const d = setInterval(daily, HOUR_MS);
      const e = setInterval(indexTick, FAST_MS);
      const first = setTimeout(daily, SLOW_MS);
      return () => (clearInterval(a), clearInterval(b), clearInterval(c), clearInterval(d), clearInterval(e), clearTimeout(first), stopPush());
    },
  };
}
