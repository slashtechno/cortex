// "Needs you": each task with calls waiting for a decision, what tasks suggested, runs and schedules that failed, and providers that cannot be reached.
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { FailedRun, FailedSchedule, NeedsYou as Needs, WaitingTask } from "@cortex/shared";
import { count } from "../lib/format.ts";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useModelLists } from "./ModelPicker.tsx";
import { FormError } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { StatusGlyph } from "./Status.tsx";
import { projectLabel, useProjects, useTasks } from "../lib/ownership.ts";

/** The project a task is in, by its shown name; null while the lists load. */
type ProjectOf = (taskId: string) => string | null;

/** Where a row comes from: its task and project, as the link that opens the task. */
function Origin({ taskId, title, project, at, className }: { taskId: string; title: string; project: string | null; at: number; className?: string }) {
  return (
    <p className={cn("flex min-w-0 items-baseline gap-1.5 text-2 text-ink-3", className)}>
      <Link to={`/t/${taskId}`} className="group flex min-w-0 items-baseline gap-1.5 hover:text-ink-2">
        <span className="shrink-0">From</span>
        <span className="truncate text-ink-2 underline decoration-rule-strong underline-offset-2 group-hover:text-ink group-hover:decoration-ink-3">{title || "Untitled"}</span>
        {project && <span className="max-w-[40%] shrink-0 truncate">· {project}</span>}
        <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden className="shrink-0 self-center" />
      </Link>
      <span className="shrink-0">· {ago(at)}</span>
    </p>
  );
}

/** A task with calls waiting: its title, how many, and the way to them. */
function WaitingRow({ t, project }: { t: WaitingTask; project: string | null }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-signal pb-3 pl-4">
        <Link to={`/t/${t.taskId}`} className="press -mx-1.5 flex items-center gap-2 rounded-1 px-1.5 py-1 text-3">
          <StatusGlyph state="waiting" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-ink">{t.title || "Untitled"}</span>
          <span className="shrink-0 font-mono text-2 text-signal-ink tabular-nums">{t.count} waiting</span>
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
        </Link>
        <p className="pl-6 text-2 text-ink-3">
          {project ? `${project} · ` : ""}
          {ago(t.since)}
        </p>
      </div>
    </div>
  );
}

/** What tasks suggested for one place, "2 notes and 1 skill suggested", linking to where they are kept. */
function SuggestedRow({ what, to }: { what: string; to: string }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-signal pb-3 pl-4">
        <Link to={to} className="press -mx-1.5 flex items-center gap-2 rounded-1 px-1.5 py-1 text-3">
          <StatusGlyph state="waiting" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-ink">{what} suggested</span>
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
        </Link>
      </div>
    </div>
  );
}

/** A provider the model lists cannot reach, with where to fix it. */
function ProviderRow({ name, error }: { name: string; error: string }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-fail pb-3 pl-4">
        <p className="flex items-center gap-2 py-1 text-3 text-ink">
          <StatusGlyph state="failed" className="shrink-0" />
          <span className="min-w-0 flex-1">{name} cannot be reached</span>
          <Link to="/settings/models" className="shrink-0 text-2 text-ink-2 underline underline-offset-2">
            Models
          </Link>
        </p>
        <p className="pl-6 text-2 break-words text-ink-3">{error}</p>
      </div>
    </div>
  );
}

function Failed({ f, project }: { f: FailedRun; project: string | null }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-fail pb-3 pl-4">
        <p className="flex items-center gap-2 py-1 text-3 text-ink">
          <StatusGlyph state="failed" className="shrink-0" /> Run failed
        </p>
        <Origin taskId={f.taskId} title={f.taskTitle} project={project} at={f.at} className="pl-6" />
        <p className="pl-6 text-2 break-words text-ink-3">{f.error}</p>
      </div>
    </div>
  );
}

/** A schedule whose last run failed: its error, and the way to it. */
function FailedScheduleRow({ w }: { w: FailedSchedule }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-fail pb-3 pl-4">
        <p className="flex items-center gap-2 py-1 text-3 text-ink">
          <StatusGlyph state="failed" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{w.title} failed</span>
          <Link to={`/scheduled#${w.id}`} className="shrink-0 text-2 text-ink-2 underline underline-offset-2">
            Scheduled
          </Link>
        </p>
        <p className="pl-6 text-2 break-words text-ink-3">{w.error}</p>
      </div>
    </div>
  );
}

export function NeedsYouList({ data, projectOf = () => null, providers = [] }: { data: Needs; projectOf?: ProjectOf; providers?: { id: string; name: string; error: string }[] }) {
  const { notes, skills, schedules } = data.suggested;
  const memory = [notes && count(notes, "note"), skills && count(skills, "skill")].filter(Boolean).join(" and ");
  const n = data.tasks.length + data.failed.length + data.schedules.length + providers.length + (memory ? 1 : 0) + (schedules ? 1 : 0);
  if (!n) return null;
  return (
    <section aria-label="Needs you, across all tasks" className="mb-6">
      <SectionTitle>Needs you · {n}</SectionTitle>
      {providers.map((p) => (
        <ProviderRow key={p.id} name={p.name} error={p.error} />
      ))}
      {data.tasks.map((t) => (
        <WaitingRow key={t.taskId} t={t} project={projectOf(t.taskId)} />
      ))}
      {memory && <SuggestedRow what={memory} to="/settings/memory" />}
      {schedules > 0 && <SuggestedRow what={count(schedules, "schedule")} to="/scheduled" />}
      {data.failed.map((f) => (
        <Failed key={f.runId} f={f} project={projectOf(f.taskId)} />
      ))}
      {data.schedules.map((w) => (
        <FailedScheduleRow key={w.id} w={w} />
      ))}
    </section>
  );
}

export function NeedsYou() {
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  const tasks = useTasks();
  const projects = useProjects();
  const projectOf: ProjectOf = (taskId) => {
    const p = projects.data?.find((x) => x.id === tasks.data?.find((t) => t.id === taskId)?.projectId);
    return p ? projectLabel(p) : null;
  };
  const lists = useModelLists();
  const providers = (lists.data ?? []).flatMap((p) => (p.error ? [{ id: p.providerId, name: p.providerName, error: p.error }] : []));
  if (needs.error) return <FormError error={needs.error} className="mb-6" />;
  return needs.data ? <NeedsYouList data={needs.data} projectOf={projectOf} providers={providers} /> : null;
}
