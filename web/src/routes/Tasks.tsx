// Tasks: every task by state (with the apps, ports and jobs each one runs, and any no task owns) or by project.
import { cn } from "../lib/cn.ts";
import { Link, useLocation, useSearchParams } from "react-router";
import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { SquarePen } from "lucide-react";
import { runState, STATE_WORD, type Activity, type AppSummary, type JobSummary, type ListenerSummary, type State, type TaskSummary } from "@cortex/shared";
import { api, loadError } from "../lib/api.ts";
import { newTaskLink } from "../lib/nav.ts";
import { childActive, listed, projectNameOf, rootOf, taskTitle, useOwnership, useProjects, useTasks, useWaiting } from "../lib/ownership.ts";
import { useSelection, type Selection } from "../lib/selection.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { byPort } from "../lib/ports.ts";
import { StopButton } from "../components/JobLog.tsx";
import { AppList } from "../components/AppList.tsx";
import { FormError, iconClass } from "../components/Form.tsx";
import { Empty, PageBody, PageHeader, SectionTitle, Tabs, Loading } from "../components/Page.tsx";
import { PortRow } from "../components/PortRow.tsx";
import { ChildTasks } from "../components/ChildTasks.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { selectedRow, SelectToggle } from "../components/SelectionBar.tsx";
import { TaskSelectionBar } from "../components/TaskSelection.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { RowLink } from "../components/RowLink.tsx";
import { Words } from "../components/CopyButton.tsx";
import { Clamp } from "../components/Clamp.tsx";

/** The groups, in the order they are shown; a waiting task is never under Working. */
const GROUPS: { state: State; title: string }[] = [
  { state: "waiting", title: STATE_WORD.waiting },
  { state: "running", title: STATE_WORD.running },
  { state: "failed", title: STATE_WORD.failed },
  { state: "done", title: "Recent" },
];

/** A running job with Stop: one that listens is shown by its port instead. */
function JobLine({ job }: { job: JobSummary }) {
  return (
    <li className="flex items-center gap-3 py-1">
      <div className="min-w-0 flex-1">
        <Clamp lines={2} className="font-mono text-1 break-words text-ink-2">
          <Words>{job.command}</Words>
        </Clamp>
      </div>
      <StopButton ids={[job.id]} job />
    </li>
  );
}

type Row = { task: TaskSummary; children: TaskSummary[]; ports: ListenerSummary[]; jobs: JobSummary[]; waiting: boolean };

function TaskRow({
  row: { task: t, children, ports, jobs, waiting },
  waitingIds,
  project,
  activity,
  apps,
  selection,
}: {
  row: Row;
  waitingIds: ReadonlySet<string>;
  project: string | null;
  activity: Activity | undefined;
  apps: AppSummary[];
  selection: Selection;
}) {
  return (
    <li className={cn("border-b border-rule py-0.5", selection.has(t.id) && selectedRow)}>
      <RowLink pick={{ selection, id: t.id, name: taskTitle(t) }} to={`/t/${t.id}`} state={waiting ? "waiting" : runState(t.status)} title={taskTitle(t)} detail={project} at={t.updatedAt} />
      {!selection.on && children.length > 0 && (
        <div className="pl-6">
          <ChildTasks
            tasks={children}
            active={(c) => childActive(c, waitingIds)}
            row={(c) => <RowLink key={c.id} to={`/t/${c.id}`} state={waitingIds.has(c.id) ? "waiting" : runState(c.status)} title={taskTitle(c)} at={c.updatedAt} />}
            className="pl-3.5"
          />
        </div>
      )}
      {!selection.on && ports.length + jobs.length > 0 && (
        <ul className="pl-6">
          {ports.map((l) => (
            <PortRow key={`${l.address}:${l.port}`} l={l} jobs={activity?.jobs ?? []} apps={apps} />
          ))}
          {jobs.map((j) => (
            <JobLine key={j.id} job={j} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The line over a view: `children` (its tabs), and Select. */
function ViewHead({ selection, label, any, children }: { selection: Selection; label?: string; any: boolean; children: ReactNode }) {
  return (
    <div className="mb-4 flex min-h-9 items-center justify-between gap-3">
      {children}
      {any && <SelectToggle selection={selection} label={label} />}
    </div>
  );
}

function ByProject({ focus, children }: { focus: string | null; children: ReactNode }) {
  const tasks = (useTasks().data ?? []).filter((t) => !t.parentId && listed(t));
  const projects = useProjects().data ?? [];
  // Home cannot be deleted, so its tasks are picked one by one.
  const home = projects.find((p) => p.isHome)?.id;
  const others = projects.filter((p) => !p.isHome);
  const selection = useSelection([...others, ...tasks].map((x) => x.id));
  const picks = [
    { label: "All tasks", ids: tasks.map((t) => t.id) },
    { label: "Empty projects", ids: others.filter((p) => !tasks.some((t) => t.projectId === p.id)).map((p) => p.id) },
  ];
  return (
    <>
      <ViewHead selection={selection} any={tasks.length + others.length > 0}>
        {children}
      </ViewHead>
      <TaskSelectionBar selection={selection} tasks={tasks} projects={others} all={[...others, ...tasks.filter((t) => t.projectId === home)].map((x) => x.id)} picks={picks} />
      <ProjectTree className="-mx-3 pb-6" focus={focus} selection={selection} />
    </>
  );
}

/** `schedule`: only that schedule's runs, answered or not. */
function ByState({ schedule, children }: { schedule: string | null; children: ReactNode }) {
  const tasks = useTasks();
  const projects = useProjects();
  // Ports and jobs change without a task event, so they are read again while the page is open.
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  const waitingIds = useWaiting();
  const pathOf = useOwnership();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash && apps.data) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [hash, apps.data]);

  const all = tasks.data ?? [];
  // Children show under their parent, so their ports, jobs and waiting calls count on the parent's row.
  const root = rootOf(all);
  const listeners = byPort(activity.data?.listeners ?? []);
  const listening = new Set(listeners.map((l) => l.jobId));
  const running = (activity.data?.jobs ?? []).filter((j) => j.state === "running" && !j.name && !listening.has(j.id));
  const waiting = new Set([...waitingIds].map(root));
  const rows: Row[] = all
    .filter((t) => !t.parentId && (schedule ? t.scheduleId === schedule : listed(t) || waiting.has(t.id)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((t) => ({
      task: t,
      children: all.filter((c) => c.id !== t.id && root(c.id) === t.id),
      ports: listeners.filter((l) => root(l.taskId) === t.id),
      jobs: running.filter((j) => root(j.taskId) === t.id),
      waiting: waiting.has(t.id),
    }));
  // A task with calls waiting for the user needs them, whatever its last run did; done and idle share Recent.
  const groupOf = (r: Row): State => (r.waiting ? "waiting" : runState(r.task.status) === "idle" ? "done" : runState(r.task.status));
  const groups = GROUPS.map((g) => ({ ...g, rows: rows.filter((r) => groupOf(r) === g.state) })).filter((g) => g.rows.length);
  const selection = useSelection(rows.map((r) => r.task.id));
  const loose = listeners.filter((l) => !root(l.taskId));
  const looseJobs = running.filter((j) => !root(j.taskId));

  return (
    <>
      <ViewHead selection={selection} label="Select tasks" any={rows.length > 0}>
        {children}
      </ViewHead>
      <TaskSelectionBar selection={selection} tasks={rows.map((r) => r.task)} all={rows.map((r) => r.task.id)} picks={groups.map((g) => ({ label: g.title, ids: g.rows.map((r) => r.task.id) }))} />
      <FormError error={loadError(tasks)} />
      {tasks.isPending && <Loading />}
      <FormError error={activity.error ?? apps.error} className="mb-4" />
      {activity.data?.listenersError && <FormError error={new Error(`Open ports could not be read: ${activity.data.listenersError}`)} className="mb-4" />}
      {!!apps.data?.length && <AppList apps={apps.data} pathOf={(x) => pathOf({ projectId: x.projectId, taskId: x.taskId })} linked={hash} />}
      {tasks.data && !rows.length && (schedule ? <Empty title="No runs" detail="Its runs show here once it has run." /> : <Empty title="No tasks yet" detail="Start one from Home or New task." />)}
      {groups.map(({ state, title, rows: group }) => (
        <section key={state} aria-label={title}>
          <SectionTitle>
            {title} · {group.length}
          </SectionTitle>
          <ul>
            {group.map((r) => (
              <TaskRow key={r.task.id} row={r} waitingIds={waitingIds} project={projectNameOf(projects.data, r.task.projectId)} activity={activity.data} apps={apps.data ?? []} selection={selection} />
            ))}
          </ul>
        </section>
      ))}
      {loose.length + looseJobs.length > 0 && (
        <section aria-label="Other ports and jobs">
          <SectionTitle>Not from a task</SectionTitle>
          <ul>
            {loose.map((l) => (
              <PortRow key={`${l.address}:${l.port}`} l={l} jobs={activity.data?.jobs ?? []} apps={apps.data ?? []} />
            ))}
            {looseJobs.map((j) => (
              <JobLine key={j.id} job={j} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Tasks() {
  const [params, setParams] = useSearchParams();
  const [stored, setBy] = useStored(STORED.tasksBy);
  // Search opens a project here by its address, whichever way the page was left.
  const by = params.get("project") ? "project" : stored;
  const schedule = params.get("schedule");
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules, enabled: !!schedule });
  const title = schedules.data?.find((w) => w.id === schedule)?.title;
  const tabs = (
    <Tabs
      value={by}
      onChange={(v) => (setBy(v), setParams({}, { replace: true }))}
      options={[
        { value: "state", label: "By state" },
        { value: "project", label: "By project" },
      ]}
    />
  );
  return (
    <>
      <PageHeader title="Tasks">
        <SearchButton />
        <Link {...newTaskLink()} aria-label="New task" title="New task" className={cn(iconClass("lg"), "border border-rule-strong bg-raised text-ink md:hidden")}>
          <SquarePen size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      </PageHeader>
      <PageBody>
        {schedule ? (
          <ByState key={schedule} schedule={schedule}>
            <p className="flex min-w-0 items-baseline gap-2 text-3">
              <span className="min-w-0 truncate text-ink">{title ? `Runs of ${title}` : "Runs"}</span>
              <Link to="/tasks" replace className="shrink-0 text-2 text-ink-2 underline underline-offset-2">
                All tasks
              </Link>
            </p>
          </ByState>
        ) : by === "state" ? (
          <ByState schedule={null}>{tabs}</ByState>
        ) : (
          <ByProject focus={params.get("project")}>{tabs}</ByProject>
        )}
      </PageBody>
    </>
  );
}
