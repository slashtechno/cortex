// Schedules: their rows and the tick that fires them. A late schedule fires once; each fire continues the schedule's task or starts a new one.
import { z } from "zod";
import {
  taskFolder,
  MAX_FILTER,
  clip,
  MAX_INSTRUCTION,
  MAX_TITLE,
  describeTiming,
  stripHidden,
  type ScheduleInput,
  type Timing,
  type ScheduleSource,
  type ScheduleSummary,
  type ScheduleBulkAction,
  type Settings,
  createTurns,
  timedOut,
  QUIET_REPLY,
  isFollowUp,
} from "@cortex/shared";
import { relative } from "node:path";
import { UNCATEGORIZED, type Store, type Schedule } from "../store/index.ts";
import type { Tasks } from "../tasks/index.ts";
import { checkTiming, localTime, nextAt, upcoming, Invalid } from "./timing.ts";
import type { SourceItem } from "./items.ts";

export { Invalid } from "./timing.ts";
export type Schedules = ReturnType<typeof createSchedules>;

// Items of a list a schedule looks at, and the seen ids it keeps: well above a feed's page (RSS and mail lists give 20 to 100), so a seen item never surfaces twice.
const CURSOR_MAX = 500;
// Liveness bounds: a stuck source or background model fails the run, and the schedule tries again at its next time.
const READ_MS = 5 * 60_000;
/** Characters of one match a schedule with nothing to do lists. */
const ITEM_CHARS = 300;

/** A source's items, uncut, and the characters of them one run may take. */
export type SourceRead = { items: SourceItem[]; limit: number };
/** An item to report, with the noticing pass's one-line reason. */
type SurfacedItem = SourceItem & { reason: string };

const NOTICE_SYSTEM = "Decide whether one new item from a watched source is worth telling the user about, by the user's filter. Answer surface when it matches the filter, skip when it does not.";
const Notice = z.object({ decision: z.enum(["surface", "skip"]), reason: z.string().describe("One short sentence telling the user what the item is") });

export function createSchedules(o: {
  store: Store;
  tasks: Tasks;
  now: () => number;
  timeZone: () => string;
  limits: () => Pick<Settings, "noticeSeconds">;
  /** Reads a stored source as an unattended read through the gate; throws when it cannot run without asking. */
  readSource: (w: Schedule, signal: AbortSignal) => Promise<SourceRead>;
  /** Why a source cannot be stored, or null when it is a read that runs without asking. */
  checkSource: (projectId: string, s: ScheduleSource) => string | null;
  /** One structured answer from the background model. */
  notice: (w: Schedule, r: { system: string; prompt: string; schema: typeof Notice; signal: AbortSignal }) => Promise<z.infer<typeof Notice>>;
  /** The model for a run's new task: the project's default, else the default. */
  modelFor: (projectId: string) => { providerId: string | null; model: string };
}) {
  const { store, tasks, now } = o;

  /** The latest fire's outcome: its run's failure, else what the fire itself recorded. */
  function last(w: Schedule): Pick<ScheduleSummary, "lastAt" | "lastStatus" | "lastResult"> {
    const { lastAt, lastStatus, lastResult } = w;
    const end = lastStatus === "ran" || lastStatus === "surfaced" ? store.scheduleRunEnd(w) : null;
    return end?.status === "error" ? { lastAt, lastStatus: "failed", lastResult: end.error ?? "The run failed." } : { lastAt, lastStatus, lastResult };
  }

  const summary = (w: Schedule): ScheduleSummary => ({
    id: w.id,
    projectId: w.projectId,
    createdBy: w.createdBy,
    originTaskId: w.originTaskId,
    originTaskTitle: w.originTaskId ? (store.task(w.originTaskId)?.title ?? null) : null,
    title: w.title,
    instruction: w.instruction,
    filter: w.filter,
    timing: w.timing,
    timingText: describeTiming(w.timing, o.timeZone()),
    nextAt: w.enabled ? w.nextAt : null,
    source: w.source,
    targetTaskId: w.targetTaskId,
    targetTaskTitle: w.targetTaskId ? (store.task(w.targetTaskId)?.title ?? null) : null,
    lastTaskId: w.lastTaskId,
    notify: w.notify,
    enabled: w.enabled,
    mode: w.mode,
    browser: w.browser,
    ...last(w),
  });

  /** A schedule that continues a task is in that task's project. */
  function projectOf(i: ScheduleInput) {
    const target = i.targetTaskId ? store.task(i.targetTaskId) : null;
    const projectId = target?.projectId ?? i.projectId ?? UNCATEGORIZED;
    if (!store.project(projectId)) throw new Invalid("No such project.");
    if (i.browser && !store.connection(i.browser)) throw new Invalid("That browser is no longer connected.");
    return projectId;
  }

  function validate(i: ScheduleInput, projectId: string) {
    const title = i.title.replace(/\s+/g, " ").trim();
    if (!title) throw new Invalid("Give it a title.");
    if (title.length > MAX_TITLE) throw new Invalid(`Keep the title to at most ${MAX_TITLE} characters.`);
    if (i.instruction.length > MAX_INSTRUCTION) throw new Invalid(`Keep the instruction to at most ${MAX_INSTRUCTION.toLocaleString("en")} characters.`);
    if ((i.filter ?? "").length > MAX_FILTER) throw new Invalid(`Keep the filter to at most ${MAX_FILTER.toLocaleString("en")} characters.`);
    if (!i.source && !i.instruction.trim()) throw new Invalid("Say what to do when it runs.");
    checkTiming(i.timing, o.timeZone());
    if (i.source) {
      const why = o.checkSource(projectId, i.source);
      if (why) throw new Invalid(why);
    }
    const target = i.targetTaskId ? store.task(i.targetTaskId) : null;
    if (i.targetTaskId && !target) throw new Invalid("The task it continues no longer exists.");
    // Each of a child's runs is reported to its parent, which would wake too.
    if (target?.kind === "child") throw new Invalid("A child task cannot be scheduled; schedule its parent.");
    return { title, instruction: i.instruction.trim(), filter: (i.filter ?? "").trim() };
  }

  /** A schedule with a change applied and checked. */
  function changed(id: string, i: Partial<ScheduleInput>) {
    const w = store.schedule(id);
    if (!w) throw new Invalid("No such schedule.");
    // A schedule that leaves a task takes the mode and browser its runs had there.
    const left = i.targetTaskId === null && w.targetTaskId ? store.task(w.targetTaskId) : null;
    const merged = { ...w, ...(left ? { mode: left.mode, browser: left.browser } : {}), ...i };
    const projectId = projectOf(merged);
    return { w, merged, projectId, clean: validate(merged, projectId) };
  }

  /** Records the outcome of a fire, with the task it started if it started one. */
  const result = (w: Schedule, status: NonNullable<Schedule["lastStatus"]>, text: string | null, taskId: string | null = null) => store.setScheduleResult(w.id, status, text, taskId);

  /**
   * Starts the work a schedule asks for and returns the task it started, if a new one. A slot fires once because `next_at` moves on
   * before it does, and each task claims `requestId` once.
   */
  function dispatch(w: Schedule, firedAt: number, items: SurfacedItem[] = []): string | null {
    const notice = { source: "schedule" as const, ref: w.id, requestId: `schedule:${w.id}:${firedAt}`, schedule: { instruction: w.instruction } };
    // Instructions are often a bare "Check the oven", so the notice says who the reply is for and what a reminder is.
    const due = [
      `"${w.title}" is due: ${w.instruction}`,
      "The reply goes to the user. If this is something only the user can do, the reply reminds them of it; if the tools can do it, do it and report.",
    ];
    // A reminder always reaches the user; what keeps checking may find nothing.
    const quiet = w.timing.kind === "once" && !w.source ? [] : [`If nothing is worth the user's time, reply with only ${QUIET_REPLY}.`];
    // A schedule with nothing to do lists its matches as the noticing pass described them, and no model runs.
    const found = items.map((it) => `- ${clip(stripHidden(it.reason || it.text).replace(/\s*\n\s*/g, " "), ITEM_CHARS)}`);
    /** Hands the work to a task; `from`: where else its files are. */
    const send = (taskId: string, from: string[] = []) =>
      w.instruction
        ? tasks.notify(taskId, { ...notice, text: [...due, ...quiet, ...items.map((it) => `- ${it.text}`), ...from].join("\n") }, "schedule")
        : tasks.notify(taskId, { ...notice, text: [`${found.length} new.`, ...found].join("\n") }, "schedule", false);
    if (w.targetTaskId) {
      send(w.targetTaskId);
      return null;
    }
    return store.tx(() => {
      const m = o.modelFor(w.projectId);
      const day = new Intl.DateTimeFormat("en-GB", { timeZone: o.timeZone(), day: "numeric", month: "short" }).format(firedAt);
      const t = store.createTask({
        projectId: w.projectId,
        providerId: m.providerId,
        model: m.model,
        mode: w.mode,
        browser: w.browser,
        scheduleId: w.id,
        title: `${w.title} · ${day}`,
      });
      // Each run has a folder of its own, so an instruction about "this task's files" means the task that set it.
      const origin = w.originTaskId ? store.task(w.originTaskId) : null;
      const from = origin ? [`This run has its own folder; the files of "${origin.title}", which set it, are in ${relative(taskFolder(t), taskFolder(origin))}/.`] : [];
      send(t.id, from);
      return t.id;
    });
  }

  // Runs in progress, so a slow one never runs twice at once; a restart ends them all, so memory is enough.
  const running = new Set<string>();
  /** Fires once at a time per schedule; a failure is recorded as its result and returned, so Run now can report it. */
  async function guarded(w: Schedule, firedAt: number): Promise<unknown> {
    running.add(w.id);
    try {
      await fire(w, firedAt);
      return null;
    } catch (e) {
      result(w, "failed", e instanceof Error ? e.message : String(e));
      return e;
    } finally {
      running.delete(w.id);
    }
  }

  // Items are judged one at a time across schedules: an item's time is spent on that item, and a burst of them holds at most one request ahead of the reviewer, titles and compaction.
  const inTurn = createTurns();

  /** Reads the source and keeps what the filter surfaces; the cursor and the dispatch commit together. */
  async function fire(w: Schedule, firedAt: number) {
    if (!w.source) {
      store.tx(() => {
        const started = dispatch(w, firedAt);
        result(w, "ran", null, started);
      });
      return;
    }
    let read: SourceRead;
    try {
      read = await o.readSource(w, AbortSignal.timeout(READ_MS));
    } catch (e) {
      return result(w, "failed", `Reading the source failed: ${e instanceof Error ? e.message : e}`);
    }
    const seen = new Set(w.cursor);
    const listed = read.items.slice(0, CURSOR_MAX);
    const unseen = listed.filter((i) => !seen.has(i.id));
    // All matches go into one notice, so a run takes what fits one tool result; the rest stay unseen.
    let chars = 0;
    const last = unseen.findIndex((i) => (chars += i.text.length) >= read.limit);
    const fresh = last < 0 ? unseen : unseen.slice(0, last + 1);
    const left = unseen.length > fresh.length ? ` ${unseen.length - fresh.length} left for the next run.` : "";
    const surfaced: SurfacedItem[] = [];
    // Items decided before a noticing pass fails are kept, so a long first read makes progress run by run.
    const decided: typeof fresh = [];
    let failure: string | null = null;
    for (const it of fresh) {
      // No filter: everything new surfaces, and no model is asked.
      if (!w.filter) {
        surfaced.push({ ...it, reason: "" });
        decided.push(it);
        continue;
      }
      let verdict: z.infer<typeof Notice>;
      let late = false;
      try {
        const prompt = `Schedule: ${w.title}\nFilter: ${w.filter}\n\nItem:\n${stripHidden(it.text)}`;
        verdict = await inTurn(async () => {
          const signal = AbortSignal.timeout(o.limits().noticeSeconds * 1000);
          try {
            return await o.notice(w, { system: NOTICE_SYSTEM, prompt: `${prompt}\n\nIt is now ${localTime(now(), o.timeZone())}.`, schema: Notice, signal });
          } finally {
            late = timedOut(signal);
          }
        });
      } catch (e) {
        // An item that takes too long is posted unjudged, so one item can never hold the schedule in place; the rest wait for the next run.
        if (late) {
          surfaced.push({ ...it, reason: `Not judged in time: ${it.text}` });
          decided.push(it);
        }
        failure = `The noticing pass failed after ${decided.length} of ${fresh.length} new: ${e instanceof Error ? e.message : e}`;
        break;
      }
      if (verdict.decision === "surface") surfaced.push({ ...it, reason: verdict.reason });
      decided.push(it);
    }
    store.tx(() => {
      const current = store.schedule(w.id);
      if (!current) return;
      // Ids still listed go last, so the cut never drops one the next read would list again.
      const known = new Set([...current.cursor, ...decided.map((i) => i.id)]);
      const still = new Set(listed.map((i) => i.id).filter((id) => known.has(id)));
      store.setScheduleCursor(w.id, [...[...known].filter((id) => !still.has(id)), ...still].slice(-CURSOR_MAX));
      const started = surfaced.length ? dispatch(current, firedAt, surfaced) : null;
      if (failure) return result(w, "failed", surfaced.length ? `${failure}. ${surfaced.length} surfaced.` : failure, started);
      if (!surfaced.length) return result(w, "quiet", fresh.length ? `${fresh.length} new, none matched the filter.${left}` : "Nothing new.");
      result(w, "surfaced", `${surfaced.length} of ${fresh.length} new surfaced.${left}`, started);
    });
  }

  /** Why a schedule cannot be started again, or null. */
  const missed = (w: { timing: Timing }): string | null => (w.timing.kind === "once" && w.timing.at <= now() ? "Its time has passed. Set a new one." : null);

  /** Resuming counts the next run from now, so a long pause does not fire at once. */
  const enable = (w: { id: string; timing: Timing }, enabled: boolean) => store.updateSchedule(w.id, { enabled, ...(enabled ? { nextAt: nextAt(w.timing, now(), o.timeZone()) } : {}) });

  const schedules = {
    list: (): ScheduleSummary[] => store.schedules().map(summary),
    /** After the time zone changes: cron schedules count their next run in the new zone. */
    rezone() {
      for (const w of store.schedules()) if (w.enabled && w.timing.kind === "cron") store.updateSchedule(w.id, { nextAt: nextAt(w.timing, now(), o.timeZone()) });
    },
    missed,
    get: (id: string): ScheduleSummary | null => {
      const w = store.schedule(id);
      return w ? summary(w) : null;
    },

    /** Why this schedule cannot be set, or changed when `id` is given, or null; create and update check the same. */
    check(i: ScheduleInput | Partial<ScheduleInput>, id?: string): string | null {
      try {
        if (id) changed(id, i);
        else validate(i as ScheduleInput, projectOf(i as ScheduleInput));
        return null;
      } catch (e) {
        if (e instanceof Invalid) return e.message;
        throw e;
      }
    },

    /** A task's schedule is a suggestion, paused until the user starts it, unless it is a one-off without a source that continues that task. */
    create(i: ScheduleInput, by: { createdBy: "user" | "agent"; originTaskId?: string | null }): ScheduleSummary {
      const projectId = projectOf(i);
      const clean = validate(i, projectId);
      const origin = by.originTaskId ? store.task(by.originTaskId) : null;
      const w = store.createSchedule({
        projectId,
        createdBy: by.createdBy,
        originTaskId: by.originTaskId ?? null,
        ...clean,
        timing: i.timing,
        nextAt: nextAt(i.timing, now(), o.timeZone()),
        source: i.source ?? null,
        targetTaskId: i.targetTaskId ?? null,
        notify: i.notify ?? true,
        enabled: by.createdBy === "user" || isFollowUp(i),
        mode: i.mode ?? origin?.mode ?? store.project(projectId)!.mode,
        browser: i.browser === undefined ? (origin?.browser ?? null) : i.browser,
      });
      return summary(w);
    },

    /** A new time starts the schedule unless `start` is false. */
    update(id: string, i: Partial<ScheduleInput>, start = true): ScheduleSummary {
      const { w, merged, projectId, clean } = changed(id, i);
      const timingChanged = JSON.stringify(merged.timing) !== JSON.stringify(w.timing);
      store.updateSchedule(id, {
        ...clean,
        timing: merged.timing,
        source: merged.source,
        targetTaskId: merged.targetTaskId,
        notify: merged.notify,
        mode: merged.mode,
        browser: merged.browser,
        projectId,
        ...(timingChanged ? { nextAt: nextAt(merged.timing, now(), o.timeZone()), ...(start ? { enabled: true } : {}) } : {}),
      });
      return summary(store.schedule(id)!);
    },

    setEnabled(id: string, enabled: boolean): ScheduleSummary {
      const w = store.schedule(id);
      if (!w) throw new Invalid("No such schedule.");
      if (w.enabled === enabled) return summary(w);
      const why = enabled && missed(w);
      if (why) throw new Invalid(why);
      enable(w, enabled);
      return summary(store.schedule(id)!);
    },

    remove: (id: string) => store.deleteSchedule(id),

    /** Pauses, resumes or deletes the named schedules in one transaction; unknown ids are skipped. Returns how many changed. */
    bulk(action: ScheduleBulkAction, ids: string[]): number {
      return store.tx(
        () =>
          ids.filter((id) => {
            const w = store.schedule(id);
            if (!w) return false;
            if (action === "delete") return store.deleteSchedule(id);
            if (w.enabled === (action === "resume") || (action === "resume" && missed(w))) return false;
            enable(w, action === "resume");
            return true;
          }).length,
      );
    },

    /** A time (now by default) on the user's clock, for a model that has to write or read one. */
    clock: (at?: number) => localTime(at ?? now(), o.timeZone()),

    preview(s: Timing): { text: string; next: number[] } {
      checkTiming(s, o.timeZone());
      return { text: describeTiming(s, o.timeZone()), next: upcoming(s, now(), o.timeZone()) };
    },

    /** Fires one schedule now, outside its schedule; one already running is left to finish. */
    async runNow(id: string) {
      const w = store.schedule(id);
      if (!w) throw new Invalid("No such schedule.");
      if (running.has(id)) throw new Invalid("It is running now.");
      const failed = await guarded(w, now());
      if (failed) throw failed;
    },

    /** Starts every due schedule once, side by side, and resolves when all have finished: `next_at` moves on first, so a schedule missed during sleep fires once, however late. A schedule still running is skipped and fires once it is free. */
    async tick() {
      const at = now();
      const started: Promise<unknown>[] = [];
      for (const w of store.dueSchedules(at)) {
        if (running.has(w.id)) continue;
        store.advanceSchedule(w.id, nextAt(w.timing, at, o.timeZone(), w.nextAt));
        started.push(guarded(w, w.nextAt!));
      }
      await Promise.all(started);
    },
  };
  return schedules;
}
