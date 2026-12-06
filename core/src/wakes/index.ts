// Wakes: the rows behind watches, follow-ups and routines, and the tick that fires them. A late wake fires once.
import type { SurfacedItem, WakeInput, WakeKind, WakeRef, WakeSchedule, WakeSource, WakeSummary } from "@cortex/shared";
import type { Store, Wake } from "../store/index.ts";
import type { Tasks } from "../tasks/index.ts";
import { checkSchedule, describe, nextAt, upcoming, BadSchedule } from "./schedule.ts";
import { itemsOf } from "./items.ts";

export { BadSchedule } from "./schedule.ts";
export type Wakes = ReturnType<typeof createWakes>;

export class Invalid extends Error {}

/** Items the noticing pass reads per wake per tick; the rest wait for the next one. */
const ITEMS_PER_TICK = 10;
const CURSOR_MAX = 500;
const NOTICE_MS = 60_000;

/** A source read that ran: its output, and how many header lines change on every read. */
export type SourceRead = { ok: boolean; output: string; skipLines?: number };

export const kindOf = (w: Pick<Wake, "source" | "schedule">): WakeKind => (w.source ? "watch" : w.schedule.kind === "once" ? "follow-up" : "routine");

const NOTICE_SYSTEM = "Decide whether one new item from a watched source is worth telling the user about, by the watch's filter. Answer surface when it matches the filter, skip when it does not.";
const NOTICE_SCHEMA = {
  type: "object",
  properties: { decision: { type: "string", enum: ["surface", "skip"] }, reason: { type: "string", description: "One short line" } },
  required: ["decision", "reason"],
};

export function createWakes(o: {
  store: Store;
  tasks: Tasks;
  now: () => number;
  timeZone: () => string;
  /** Quiet hours hold every wake until they end; it then fires once. */
  quiet: () => boolean;
  /** Reads a stored source as an unattended read through the gate; throws when it cannot run without asking. */
  readSource: (w: Wake, signal: AbortSignal) => Promise<SourceRead>;
  /** Why a source cannot be stored, or null when it is a read that runs without asking. */
  checkSource: (projectId: string, s: WakeSource) => string | null;
  /** One structured answer from the background model. */
  notice: (r: { system: string; prompt: string; schema: Record<string, unknown>; signal: AbortSignal }) => Promise<unknown>;
  /** The model for a routine's new task: the project's default, else the default. */
  modelFor: (projectId: string) => { providerId: string | null; model: string };
}) {
  const { store, tasks, now } = o;

  const summary = (w: Wake): WakeSummary => ({
    id: w.id,
    projectId: w.projectId,
    kind: kindOf(w),
    createdBy: w.createdBy,
    originTaskId: w.originTaskId,
    originTaskTitle: w.originTaskId ? (store.task(w.originTaskId)?.title ?? null) : null,
    title: w.title,
    instruction: w.instruction,
    filter: w.filter,
    schedule: w.schedule,
    scheduleText: describe(w.schedule, o.timeZone()),
    nextAt: w.enabled ? w.nextAt : null,
    source: w.source,
    target: w.target,
    targetTaskId: w.targetTaskId,
    targetTaskTitle: w.targetTaskId ? (store.task(w.targetTaskId)?.title ?? null) : null,
    notify: w.notify,
    enabled: w.enabled,
    lastAt: w.lastAt,
    lastStatus: w.lastStatus,
    lastResult: w.lastResult,
  });

  const refOf = (w: Wake, items?: SurfacedItem[]): WakeRef => ({
    id: w.id,
    kind: kindOf(w),
    title: w.title,
    instruction: w.instruction,
    ...(w.filter ? { filter: w.filter } : {}),
    ...(items ? { items } : {}),
  });

  function validate(i: WakeInput, projectId: string) {
    const title = i.title.replace(/\s+/g, " ").trim();
    if (!title) throw new Invalid("Give it a title.");
    if (title.length > 80) throw new Invalid("Keep the title under 80 characters.");
    if (i.instruction.length > 4000) throw new Invalid("Keep the instruction under 4,000 characters.");
    if ((i.filter ?? "").length > 1000) throw new Invalid("Keep the filter under 1,000 characters.");
    if (!i.source && !i.instruction.trim()) throw new Invalid("Say what to do when it runs.");
    try {
      checkSchedule(i.schedule, o.timeZone());
    } catch (e) {
      throw new Invalid(e instanceof BadSchedule ? e.message : String(e));
    }
    if (i.source) {
      const why = o.checkSource(projectId, i.source);
      if (why) throw new Invalid(why);
    }
    if (i.target === "task" && !(i.targetTaskId && store.task(i.targetTaskId))) throw new Invalid("Choose the task it reports to.");
    return { title, instruction: i.instruction.trim(), filter: (i.filter ?? "").trim() };
  }

  /** Records the outcome of a fire; a failure also says what to do. */
  const result = (w: Wake, status: NonNullable<Wake["lastStatus"]>, text: string) => store.setWakeResult(w.id, status, text);

  /** Starts the work a wake asks for. `firedAt` keys the request, so a retried fire is a no-op. */
  function dispatch(w: Wake, firedAt: number, items?: SurfacedItem[]) {
    const ref = refOf(w, items);
    const requestId = `wake:${w.id}:${firedAt}`;
    const lines = [`${ref.kind} "${w.title}" is due.`, w.instruction, ...(items ?? []).map((it) => `- ${it.text}`)].filter(Boolean);
    // Updates notices only append; the tick then starts one run that reads every due wake together.
    if (w.target === "updates") return tasks.notify(store.updatesTask().id, { source: "wake", ref: w.id, text: lines.join("\n"), requestId, wake: ref }, "wake", false);
    if (w.target === "task" && w.targetTaskId && store.task(w.targetTaskId)) return tasks.notify(w.targetTaskId, { source: "wake", ref: w.id, text: lines.join("\n"), requestId, wake: ref }, "wake");
    if (w.target === "task") return result(w, "failed", "The task it reports to was deleted.");
    // A routine run is its own task; Updates gets a one-line link to it.
    store.tx(() => {
      if (!store.claimRequest(store.updatesTask().id, requestId)) return;
      const m = o.modelFor(w.projectId);
      const day = new Intl.DateTimeFormat("en-GB", { timeZone: o.timeZone(), day: "numeric", month: "short" }).format(firedAt);
      const t = store.createTask({ projectId: w.projectId, providerId: m.providerId, model: m.model, kind: "routine_run", wakeId: w.id, title: `${w.title} · ${day}` });
      store.append(store.updatesTask().id, "post", { text: `Started [${t.title}](/t/${t.id}).`, label: ref.kind, title: w.title, wakeId: w.id, taskId: t.id, notify: false });
      tasks.notify(t.id, { source: "wake", ref: w.id, text: lines.join("\n"), requestId, wake: ref }, "wake");
    });
  }

  /** Reads the source and keeps what the filter surfaces; the cursor and the dispatch commit together. */
  async function fire(w: Wake, firedAt: number) {
    if (!w.source) {
      store.tx(() => {
        dispatch(w, firedAt);
        result(w, "ran", w.target === "new_task" ? "Started a run." : "Ran.");
      });
      return;
    }
    const signal = AbortSignal.timeout(5 * 60_000);
    let read: SourceRead;
    try {
      read = await o.readSource(w, signal);
    } catch (e) {
      return result(w, "failed", `Reading the source failed: ${e instanceof Error ? e.message : e}`);
    }
    if (!read.ok) return result(w, "failed", `The source returned an error: ${read.output.slice(0, 300)}`);
    const seen = new Set(w.cursor);
    const fresh = itemsOf(read.output, read.skipLines).filter((i) => !seen.has(i.id));
    const batch = fresh.slice(0, ITEMS_PER_TICK);
    const surfaced: SurfacedItem[] = [];
    for (const it of batch) {
      let verdict: { decision?: string; reason?: string };
      try {
        verdict = (await o.notice({
          system: NOTICE_SYSTEM,
          prompt: `Watch: ${w.title}\nFilter: ${w.filter || w.instruction || "anything new"}\n\nItem:\n${it.text}`,
          schema: NOTICE_SCHEMA,
          signal: AbortSignal.any([signal, AbortSignal.timeout(NOTICE_MS)]),
        })) as typeof verdict;
      } catch (e) {
        // The cursor stays put, so these items are read again next time.
        return result(w, "failed", `The noticing pass failed: ${e instanceof Error ? e.message : e}`);
      }
      if (verdict?.decision === "surface") surfaced.push({ ...it, reason: String(verdict.reason ?? "").slice(0, 300) });
    }
    store.tx(() => {
      const current = store.wake(w.id);
      if (!current) return;
      store.setWakeCursor(w.id, [...current.cursor, ...batch.map((i) => i.id)].slice(-CURSOR_MAX));
      const left = fresh.length - batch.length;
      if (!surfaced.length) return result(w, "quiet", batch.length ? `${batch.length} new, none matched the filter.${left ? ` ${left} left for the next check.` : ""}` : "Nothing new.");
      dispatch(current, firedAt, surfaced);
      result(w, "surfaced", `${surfaced.length} of ${batch.length} new surfaced.${left ? ` ${left} left for the next check.` : ""}`);
    });
  }

  let ticking = false;

  const wakes = {
    list: (): WakeSummary[] => store.wakes().map(summary),
    get: (id: string): WakeSummary | null => {
      const w = store.wake(id);
      return w ? summary(w) : null;
    },

    create(i: WakeInput, by: { createdBy: "user" | "agent"; originTaskId?: string | null }): WakeSummary {
      const projectId = i.projectId ?? "p_home";
      if (!store.project(projectId)) throw new Invalid("No such project.");
      const clean = validate(i, projectId);
      const w = store.createWake({
        projectId,
        createdBy: by.createdBy,
        originTaskId: by.originTaskId ?? null,
        ...clean,
        schedule: i.schedule,
        nextAt: nextAt(i.schedule, now(), o.timeZone()),
        source: i.source ?? null,
        target: i.target,
        targetTaskId: i.target === "task" ? (i.targetTaskId ?? null) : null,
        notify: i.notify ?? true,
        enabled: true,
      });
      return summary(w);
    },

    update(id: string, i: Partial<WakeInput>): WakeSummary {
      const w = store.wake(id);
      if (!w) throw new Invalid("No such wake.");
      const merged: WakeInput = {
        title: i.title ?? w.title,
        instruction: i.instruction ?? w.instruction,
        filter: i.filter ?? w.filter,
        schedule: i.schedule ?? w.schedule,
        source: i.source === undefined ? w.source : i.source,
        target: i.target ?? w.target,
        targetTaskId: i.targetTaskId === undefined ? w.targetTaskId : i.targetTaskId,
        notify: i.notify ?? w.notify,
      };
      const clean = validate(merged, w.projectId);
      const scheduleChanged = JSON.stringify(merged.schedule) !== JSON.stringify(w.schedule);
      store.updateWake(id, {
        ...clean,
        schedule: merged.schedule,
        source: merged.source ?? null,
        target: merged.target,
        targetTaskId: merged.target === "task" ? (merged.targetTaskId ?? null) : null,
        notify: merged.notify ?? true,
        ...(scheduleChanged ? { nextAt: nextAt(merged.schedule, now(), o.timeZone()), enabled: true } : {}),
      });
      return summary(store.wake(id)!);
    },

    /** Resuming counts the next run from now, so a long pause does not fire at once. */
    setEnabled(id: string, enabled: boolean): WakeSummary {
      const w = store.wake(id);
      if (!w) throw new Invalid("No such wake.");
      store.updateWake(id, { enabled, ...(enabled ? { nextAt: nextAt(w.schedule, now(), o.timeZone()) } : {}) });
      return summary(store.wake(id)!);
    },

    remove: (id: string) => store.deleteWake(id),

    preview(s: WakeSchedule): { text: string; next: number[] } {
      try {
        checkSchedule(s, o.timeZone());
      } catch (e) {
        throw new Invalid(e instanceof Error ? e.message : String(e));
      }
      return { text: describe(s, o.timeZone()), next: upcoming(s, now(), o.timeZone()) };
    },

    /** Fires one wake now, outside its schedule. */
    async runNow(id: string) {
      const w = store.wake(id);
      if (!w) throw new Invalid("No such wake.");
      await fire(w, now());
      wakes.kickUpdates();
    },

    /** Starts an Updates run when wake notices arrived after its last run; also called at boot, for a tick cut off before it. */
    kickUpdates() {
      const u = store.updatesTask();
      const events = store.events(u.id, Math.max(0, u.seq - 200));
      const lastEnd = events.findLast((e) => e.type === "run.finished")?.seq ?? 0;
      if (events.some((e) => e.seq > lastEnd && e.type === "notice" && e.data.source === "wake")) tasks.kick(u.id, "wake");
    },

    /** Fires every due wake once: `next_at` moves on first, so a wake missed during sleep fires once, however late. */
    async tick() {
      if (ticking || o.quiet()) return;
      ticking = true;
      try {
        const at = now();
        for (const w of store.dueWakes(at)) {
          if (!store.advanceWake(w.id, w.nextAt!, nextAt(w.schedule, at, o.timeZone(), w.nextAt))) continue;
          try {
            await fire(w, w.nextAt!);
          } catch (e) {
            result(w, "failed", e instanceof Error ? e.message : String(e));
          }
        }
        wakes.kickUpdates();
      } finally {
        ticking = false;
      }
    },
  };
  return wakes;
}
