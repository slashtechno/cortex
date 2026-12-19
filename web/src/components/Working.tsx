// "Working": every top task with a run in progress, its own or a child's, with one Stop for all of them.
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { CircleStop } from "lucide-react";
import { count, runState, type TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { projectNameOf, rootOf, useProjects, useTasks } from "../lib/ownership.ts";
import { STOP_RUN_HINT } from "./Composer.tsx";
import { FormError } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { StatusGlyph } from "./Status.tsx";

/** `running`: the task and its children whose runs are in progress, which Stop ends together. */
function Row({ task: t, running, project }: { task: TaskSummary; running: TaskSummary[]; project: string | null }) {
  const stop = useMutation({ mutationFn: () => Promise.all(running.map((r) => api.stop(r.id))) });
  const children = running.filter((r) => r.id !== t.id).length;
  return (
    <li className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="max-md:invisible" />
      <div className="border-l-2 border-ink pb-3 pl-4">
        <div className="flex items-center gap-2">
          <Link to={`/t/${t.id}`} className="press -mx-1.5 flex min-w-0 flex-1 items-center gap-2 rounded-1 px-1.5 py-1">
            <StatusGlyph state="running" className="shrink-0" />
            <span className="min-w-0 truncate text-3 text-ink">{t.title || "Untitled"}</span>
            {children > 0 && <span className="shrink-0 text-2 text-ink-3">· {count(children, "child task")}</span>}
            {project && <span className="shrink-0 truncate text-2 text-ink-3 max-sm:hidden">· {project}</span>}
          </Link>
          <button
            type="button"
            onClick={() => stop.mutate()}
            disabled={stop.isPending}
            title={children ? "Stops this task's run and its child tasks. Background jobs and schedules keep going." : STOP_RUN_HINT}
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
  const all = tasks.data ?? [];
  const root = rootOf(all);
  // A child's run counts on its parent's row, so five children read as one task at work.
  const groups = new Map<string, TaskSummary[]>();
  for (const t of all) {
    if (runState(t.status) !== "running") continue;
    const id = root(t.id) ?? t.id;
    groups.set(id, [...(groups.get(id) ?? []), t]);
  }
  const rows = [...groups].flatMap(([id, running]) => {
    const top = all.find((t) => t.id === id);
    return top ? [{ top, running }] : [];
  });
  if (!rows.length) return null;
  return (
    <section aria-label="Working" className="mb-6">
      <SectionTitle>Working · {rows.length}</SectionTitle>
      <ul>
        {rows.map(({ top, running }) => (
          <Row key={top.id} task={top} running={running} project={projectNameOf(projects.data, top.projectId)} />
        ))}
      </ul>
    </section>
  );
}
