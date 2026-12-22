// "Working": every top task with a run in progress, its own or a child's, with one Stop for all of them.
import { count, runState, type TaskSummary } from "@cortex/shared";
import { projectNameOf, rootOf, taskTitle, useProjects, useTasks } from "../lib/ownership.ts";
import { STOP_RUN_HINT } from "./Composer.tsx";
import { Entry } from "./Entry.tsx";
import { StopButton } from "./JobLog.tsx";
import { SectionTitle } from "./Page.tsx";
import { RowLink } from "./RowLink.tsx";

/** `running`: the task and its children whose runs are in progress, which Stop ends together. */
function Row({ task: t, running, project }: { task: TaskSummary; running: TaskSummary[]; project: string | null }) {
  const children = running.filter((r) => r.id !== t.id).length;
  const detail = [children > 0 && count(children, "child task"), project].filter(Boolean).join(" · ");
  return (
    <li>
      <Entry state="running" gap="sm">
        <div className="flex items-center gap-2">
          <RowLink state="running" to={`/t/${t.id}`} title={taskTitle(t)} detail={detail} className="flex-1" />
          <StopButton ids={running.map((r) => r.id)} title={children ? "Stops this task's run and its child tasks. Background jobs and schedules keep going." : STOP_RUN_HINT} />
        </div>
      </Entry>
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
