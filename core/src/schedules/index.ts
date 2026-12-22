// Schedules: the rows behind watches, follow-ups and routines, and the tick that fires them. A late schedule fires once; each fire continues its one-off's task or starts a task of its own.
import { z } from "zod";
import {
  MAX_FILTER,
  clip,
  MAX_INSTRUCTION,
  MAX_TITLE,
  describeTiming,
  stripHidden,
  type SurfacedItem,
  type ScheduleInput,
  type ScheduleRef,
  type Timing,
  type ScheduleSource,
  type ScheduleSummary,
  type ScheduleBulkAction,
  type Settings,
} from "@cortex/shared";
import { relative } from "node:path";
import { HOME_PROJECT, QUIET_REPLY, folderOf, scheduleKind, type Store, type Schedule } from "../store/index.ts";
import type { Tasks } from "../tasks/index.ts";
import { checkTiming, clockText, localTime, nextAt, upcoming, BadTiming } from "./timing.ts";
import { itemsOf, type SourceItem } from "./items.ts";
import { clockLine } from "../ports/model.ts";

export { BadTiming } from "./timing.ts";
export type Schedules = ReturnType<typeof createSchedules>;

export class Invalid extends Error {}

// Seen item ids a watch keeps: well above a feed's page (RSS and mail lists give 20 to 100), so a seen item never surfaces twice.
const CURSOR_MAX = 500;
// Liveness bounds: a stuck source or background model fails the run, and the watch tries again at its next time.
const READ_MS = 5 * 60_000;
/** Characters of one match a watch with nothing to do lists. */
const ITEM_CHARS = 300;

/** A source read that ran: its output, and how many header lines change on every read. */
export type SourceRead = { ok: boolean; output: string; skipLines?: number; items?: SourceItem[] };

const NOTICE_SYSTEM = "Decide whether one new item from a watched source is worth telling the user about, by the watch's filter. Answer surface when it matches the filter, skip when it does not.";
const Notice = z.object({ decision: z.enum(["surface", "skip"]), reason: z.string().describe("One short sentence telling the user what the item is") });

export function createSchedules(o: {
  store: Store;
  tasks: Tasks;
  now: () => number;
  timeZone: () => string;
  limits: () => Pick<Settings, "everyMinutes" | "noticeSeconds">;
  /** Reads a stored source as an unattended read through the gate; throws when it cannot run without asking. */
  readSource: (w: Schedule, signal: AbortSignal) => Promise<SourceRead>;
  /** Why a source cannot be stored, or null when it is a read that runs without asking. */
  checkSource: (projectId: string, s: ScheduleSource) => string | null;
  /** One structured answer from the background model. */
  notice: (w: Schedule, r: { system: string; prompt: string; schema: typeof Notice; signal: AbortSignal }) => Promise<z.infer<typeof Notice>>;
  /** The model for a routine's new task: the project's default, else the default. */
  modelFor: (projectId: string) => { providerId: string | null; model: string };
}) {
  const { store, tasks, now } = o;

  const summary = (w: Schedule): ScheduleSummary => ({
    id: w.id,
    projectId: w.projectId,
    kind: scheduleKind(w),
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
    lastAt: w.lastAt,
    lastStatus: w.lastStatus,
    lastResult: w.lastResult,
  });

  const refOf = (w: Schedule, items?: SurfacedItem[]): ScheduleRef => ({
    id: w.id,
    kind: scheduleKind(w),
    title: w.title,
    instruction: w.instruction,
    ...(w.filter ? { filter: w.filter } : {}),
    ...(items ? { items } : {}),
  });

  /** A follow-up is in its task's project. */
  function projectOf(i: ScheduleInput) {
    const target = i.targetTaskId ? store.task(i.targetTaskId) : null;
    const projectId = target?.projectId ?? i.projectId ?? HOME_PROJECT;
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
    try {
      checkTiming(i.timing, o.timeZone(), o.limits().everyMinutes);
    } catch (e) {
      throw new Invalid(e instanceof BadTiming ? e.message : String(e));
    }
    if (i.source) {
      const why = o.checkSource(projectId, i.source);
      if (why) throw new Invalid(why);
    }
    if (i.targetTaskId && !store.task(i.targetTaskId)) throw new Invalid("The task it reports to no longer exists.");
    if (i.targetTaskId && i.source) throw new Invalid("A follow-up runs in its task and reads no source; set a watch instead.");
    // Each repeat gets a fresh task, so yesterday's untrusted content is not in today's prompt and a small model's window never fills.
    if (i.targetTaskId && i.timing.kind !== "once") throw new Invalid("Only a one-off continues a task; a repeat runs in a task of its own each time.");
    return { title, instruction: i.instruction.trim(), filter: (i.filter ?? "").trim() };
  }

  /** Records the outcome of a fire, with the task it started if it started one. */
  const result = (w: Schedule, status: NonNullable<Schedule["lastStatus"]>, text: string, taskId: string | null = null) => store.setScheduleResult(w.id, status, text, taskId);

  /**
   * Starts the work a schedule asks for and returns the task it started, if a new one. A slot fires once because `next_at` moves on
   * before it does, and each task claims `requestId` once.
   */
  function dispatch(w: Schedule, firedAt: number, items?: SurfacedItem[]): string | null {
    const ref = refOf(w, items);
    const requestId = `schedule:${w.id}:${firedAt}`;
    // Instructions are often a bare "Check the oven", so the notice says who the reply is for and what a reminder is.
    const due = w.instruction
      ? [`"${w.title}" is due: ${w.instruction}`, "The reply goes to the user. If this is something only the user can do, the reply reminds them of it; if the tools can do it, do it and report."]
      : [`"${w.title}" is due.`];
    const matches = (items ?? []).map((it) => `- ${it.text}`);
    if (w.targetTaskId) {
      tasks.notify(w.targetTaskId, { source: "schedule", ref: w.id, text: [...due, ...matches].join("\n"), requestId, schedule: ref }, "schedule");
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
        kind: "scheduled",
        scheduleId: w.id,
        title: `${w.title} · ${day}`,
      });
      // A watch with nothing to do lists its matches as the noticing pass described them, and no model runs.
      if (!w.instruction) {
        const found = (items ?? []).map((it) => `- ${clip(stripHidden(it.reason || it.text).replace(/\s*\n\s*/g, " "), ITEM_CHARS)}`);
        tasks.notify(t.id, { source: "schedule", ref: w.id, text: [`${found.length} new.`, ...found].join("\n"), requestId, schedule: ref }, "schedule", false);
        return t.id;
      }
      // Each run has a folder of its own, so an instruction about "this task's files" means the task that set it.
      const origin = w.originTaskId ? store.task(w.originTaskId) : null;
      const from = origin ? [`This run has its own folder; the files of "${origin.title}", which set it, are in ${relative(folderOf(t), folderOf(origin))}/.`] : [];
      const quiet = `If nothing is worth the user's time, reply with only ${QUIET_REPLY}.`;
      tasks.notify(t.id, { source: "schedule", ref: w.id, text: [...due, quiet, ...matches, ...from].join("\n"), requestId, schedule: ref }, "schedule");
      return t.id;
    });
  }

  // Runs in progress, so a slow watch never runs twice at once; a restart ends them all, so memory is enough.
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

  // Items are judged one at a time across watches: an item's time is spent on that item, and a burst of watches holds at most one request ahead of the reviewer, titles and compaction.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const mine = turn.then(fn, fn);
    turn = mine.catch(() => {});
    return mine;
  };

  /** Reads the source and keeps what the filter surfaces; the cursor and the dispatch commit together. */
  async function fire(w: Schedule, firedAt: number) {
    if (!w.source) {
      store.tx(() => {
        const started = dispatch(w, firedAt);
        result(w, "ran", w.targetTaskId ? "Sent to its task." : "Started a run.", started);
      });
      return;
    }
    let read: SourceRead;
    try {
      read = await o.readSource(w, AbortSignal.timeout(READ_MS));
    } catch (e) {
      return result(w, "failed", `Reading the source failed: ${e instanceof Error ? e.message : e}`);
    }
    if (!read.ok) return result(w, "failed", `The source returned an error: ${read.output.trim()}`);
    const seen = new Set(w.cursor);
    const fresh = (read.items ?? itemsOf(read.output, read.skipLines)).filter((i) => !seen.has(i.id));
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
      try {
        const prompt = `Watch: ${w.title}\nFilter: ${w.filter}\n\nItem:\n${stripHidden(it.text)}`;
        verdict = await inTurn(() =>
          o.notice(w, { system: NOTICE_SYSTEM, prompt: `${prompt}\n\n${clockLine(clockText(now(), o.timeZone()))}`, schema: Notice, signal: AbortSignal.timeout(o.limits().noticeSeconds * 1000) }),
        );
      } catch (e) {
        // An item that takes too long is posted unjudged, so one item can never hold the watch in place; the rest wait for the next run.
        if (e instanceof Error && e.name === "TimeoutError") {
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
      store.setScheduleCursor(w.id, [...current.cursor, ...decided.map((i) => i.id)].slice(-CURSOR_MAX));
      const started = surfaced.length ? dispatch(current, firedAt, surfaced) : null;
      if (failure) return result(w, "failed", surfaced.length ? `${failure}. ${surfaced.length} surfaced.` : failure, started);
      if (!surfaced.length) return result(w, "quiet", fresh.length ? `${fresh.length} new, none matched the filter.` : "Nothing new.");
      result(w, "surfaced", `${surfaced.length} of ${fresh.length} new surfaced.`, started);
    });
  }

  /** Resuming counts the next run from now, so a long pause does not fire at once. */
  const enable = (w: { id: string; timing: Timing }, enabled: boolean) => store.updateSchedule(w.id, { enabled, ...(enabled ? { nextAt: nextAt(w.timing, now(), o.timeZone()) } : {}) });

  const schedules = {
    list: (): ScheduleSummary[] => store.schedules().map(summary),
    /** After the time zone changes: cron schedules count their next run in the new zone. */
    rezone() {
      for (const w of store.schedules()) if (w.enabled && w.timing.kind === "cron") store.updateSchedule(w.id, { nextAt: nextAt(w.timing, now(), o.timeZone()) });
    },
    get: (id: string): ScheduleSummary | null => {
      const w = store.schedule(id);
      return w ? summary(w) : null;
    },

    /** Why this schedule cannot be set, or null; create checks the same. */
    check(i: ScheduleInput): string | null {
      try {
        validate(i, projectOf(i));
        return null;
      } catch (e) {
        if (e instanceof Invalid) return e.message;
        throw e;
      }
    },

    /** A task's schedule is a suggestion, paused until the user starts it, unless it is a one-off that continues that task. */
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
        enabled: by.createdBy === "user" || !!i.targetTaskId,
        mode: i.mode ?? origin?.mode ?? store.project(projectId)!.mode,
        browser: i.browser === undefined ? (origin?.browser ?? null) : i.browser,
      });
      return summary(w);
    },

    update(id: string, i: Partial<ScheduleInput>): ScheduleSummary {
      const w = store.schedule(id);
      if (!w) throw new Invalid("No such schedule.");
      const merged: ScheduleInput = {
        title: i.title ?? w.title,
        instruction: i.instruction ?? w.instruction,
        filter: i.filter ?? w.filter,
        timing: i.timing ?? w.timing,
        source: i.source === undefined ? w.source : i.source,
        targetTaskId: i.targetTaskId === undefined ? w.targetTaskId : i.targetTaskId,
        notify: i.notify ?? w.notify,
        mode: i.mode ?? w.mode,
        browser: i.browser === undefined ? w.browser : i.browser,
      };
      const target = merged.targetTaskId ? store.task(merged.targetTaskId) : null;
      const clean = validate(merged, target?.projectId ?? w.projectId);
      const timingChanged = JSON.stringify(merged.timing) !== JSON.stringify(w.timing);
      store.updateSchedule(id, {
        ...clean,
        timing: merged.timing,
        source: merged.source ?? null,
        targetTaskId: merged.targetTaskId ?? null,
        notify: merged.notify ?? true,
        mode: merged.mode ?? w.mode,
        browser: merged.browser ?? null,
        ...(target ? { projectId: target.projectId } : {}),
        ...(timingChanged ? { nextAt: nextAt(merged.timing, now(), o.timeZone()), enabled: true } : {}),
      });
      return summary(store.schedule(id)!);
    },

    setEnabled(id: string, enabled: boolean): ScheduleSummary {
      const w = store.schedule(id);
      if (!w) throw new Invalid("No such schedule.");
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
            if (w.enabled === (action === "resume")) return false;
            enable(w, action === "resume");
            return true;
          }).length,
      );
    },

    /** A time (now by default) on the user's clock, for a model that has to write or read one. */
    clock: (at?: number) => localTime(at ?? now(), o.timeZone()),

    preview(s: Timing): { text: string; next: number[] } {
      try {
        checkTiming(s, o.timeZone(), o.limits().everyMinutes);
      } catch (e) {
        throw new Invalid(e instanceof Error ? e.message : String(e));
      }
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
        const next = nextAt(w.timing, at, o.timeZone(), w.nextAt);
        // The shortest repeat in Limits holds for schedules made before it was raised, too.
        const spaced = next === null ? null : Math.max(next, at + o.limits().everyMinutes * 60_000);
        if (!store.advanceSchedule(w.id, w.nextAt!, spaced)) continue;
        started.push(guarded(w, w.nextAt!));
      }
      await Promise.all(started);
    },
  };
  return schedules;
}
