// "Working": every task with a run in progress, with Stop beside each.
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { CircleStop } from "lucide-react";
import { runState, type TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { projectLabel, useProjects, useTasks } from "../lib/ownership.ts";
import { FormError } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { StatusGlyph } from "./Status.tsx";

function Row({ task: t, project }: { task: TaskSummary; project: string | null }) {
  const stop = useMutation({ mutationFn: () => api.stop(t.id) });
  return (
    <li className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-ink pb-3 pl-4">
        <div className="flex items-center gap-2">
          <Link to={`/t/${t.id}`} className="press -mx-1.5 flex min-w-0 flex-1 items-center gap-2 rounded-1 px-1.5 py-1">
            <StatusGlyph state="running" className="shrink-0" />
            <span className="min-w-0 truncate text-3 text-ink">{t.title || "Untitled"}</span>
            {project && <span className="shrink-0 truncate text-2 text-ink-3">· {project}</span>}
          </Link>
          <button
            type="button"
            onClick={() => stop.mutate()}
            disabled={stop.isPending}
            title="Stops this run. Background jobs and schedules keep going."
            className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-1 border border-rule-strong px-2.5 text-2 text-ink disabled:opacity-50"
          >
            <CircleStop size={14} strokeWidth={1.75} aria-hidden /> Stop
          </button>
        </div>
        <FormError error={stop.error} className="pl-6" />
      </div>
    </li>
  );
}

export function Working() {
  const tasks = useTasks();
  const projects = useProjects();
  const working = (tasks.data ?? []).filter((t) => runState(t.status) === "running");
  if (!working.length) return null;
  const projectOf = (t: TaskSummary) => {
    const p = projects.data?.find((x) => x.id === t.projectId);
    return p && !p.isHome ? projectLabel(p) : null;
  };
  return (
    <section aria-label="Working" className="mb-6">
      <SectionTitle>Working · {working.length}</SectionTitle>
      <ul>
        {working.map((t) => (
          <Row key={t.id} task={t} project={projectOf(t)} />
        ))}
      </ul>
    </section>
  );
}
