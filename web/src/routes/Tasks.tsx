// Tasks: every task by state (with the apps, ports and jobs each one runs, and any no task owns) or by project.
import { Link, useLocation, useSearchParams } from "react-router";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { SquarePen } from "lucide-react";
import { runState, STATE_WORD, type Activity, type AppSummary, type JobSummary, type ListenerSummary, type State, type TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { newTaskLink } from "../lib/nav.ts";
import { listed, projectNameOf, useOwnership, useProjects, useTasks } from "../lib/ownership.ts";
import { byPort } from "../lib/ports.ts";
import { StopButton } from "../components/JobLog.tsx";
import { AppRow } from "../components/AppRow.tsx";
import { FormError } from "../components/Form.tsx";
import { Empty, PageBody, PageHeader, SectionTitle, Tabs, Loading } from "../components/Page.tsx";
import { PortRow } from "../components/PortRow.tsx";
import { ProjectTree } from "../components/ProjectTree.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { StatusGlyph } from "../components/Status.tsx";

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
      <span className="min-w-0 flex-1 truncate font-mono text-1 text-ink-2" title={job.command}>
        {job.command}
      </span>
      <StopButton id={job.id} small />
    </li>
  );
}

type Row = { task: TaskSummary; ports: ListenerSummary[]; jobs: JobSummary[]; waiting: boolean };

function TaskRow({ row: { task: t, ports, jobs, waiting }, project, activity, apps, now }: { row: Row; project: string | null; activity: Activity | undefined; apps: AppSummary[]; now: number }) {
  return (
    <li className="border-b border-rule py-1.5">
      <Link to={`/t/${t.id}`} className="press -mx-1.5 flex min-w-0 items-center gap-2 rounded-1 px-1.5 py-1">
        <StatusGlyph state={waiting ? "waiting" : runState(t.status)} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-3 text-ink">{t.title || "Untitled"}</span>
        <span className="shrink-0 text-2 text-ink-3 tabular-nums">{ago(t.updatedAt, now)}</span>
      </Link>
      {project && <p className="truncate pl-6 text-2 text-ink-3">{project}</p>}
      {ports.length + jobs.length > 0 && (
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

/** `schedule`: only that schedule's runs, answered or not. */
function ByState({ schedule }: { schedule: string | null }) {
  const tasks = useTasks();
  const projects = useProjects();
  // Ports and jobs change without a task event, so they are read again while the page is open.
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  const pathOf = useOwnership();
  const { hash } = useLocation();
  const now = Date.now();
  useEffect(() => {
    if (hash && apps.data) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [hash, apps.data]);
  if (tasks.error) return <FormError error={tasks.error} />;
  if (!tasks.data) return <Loading />;

  // Children show inside their parent's task, so their ports, jobs and waiting calls count on the parent's row.
  const byId = new Map(tasks.data.map((t) => [t.id, t]));
  const rootOf = (id: string | null) => {
    let t = id ? byId.get(id) : undefined;
    while (t?.parentId && byId.has(t.parentId)) t = byId.get(t.parentId);
    return t?.id ?? null;
  };
  const listeners = byPort(activity.data?.listeners ?? []);
  const listening = new Set(listeners.map((l) => l.jobId));
  const running = (activity.data?.jobs ?? []).filter((j) => j.state === "running" && !j.name && !listening.has(j.id));
  const waiting = new Set((needs.data?.tasks ?? []).map((w) => rootOf(w.taskId)));
  const rows: Row[] = tasks.data
    .filter((t) => !t.parentId && (schedule ? t.scheduleId === schedule : listed(t) || waiting.has(t.id)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((t) => ({ task: t, ports: listeners.filter((l) => rootOf(l.taskId) === t.id), jobs: running.filter((j) => rootOf(j.taskId) === t.id), waiting: waiting.has(t.id) }));
  // A task with calls waiting for the user needs them, whatever its last run did; done and idle share Recent.
  const groupOf = (r: Row): State => (r.waiting ? "waiting" : runState(r.task.status) === "idle" ? "done" : runState(r.task.status));
  const loose = listeners.filter((l) => !rootOf(l.taskId));
  const looseJobs = running.filter((j) => !rootOf(j.taskId));

  return (
    <>
      <FormError error={activity.error ?? apps.error} className="mb-4" />
      {activity.data?.listenersError && <FormError error={new Error(`Open ports could not be read: ${activity.data.listenersError}`)} className="mb-4" />}
      {!!apps.data?.length && (
        <>
          <SectionTitle>Apps</SectionTitle>
          <ul>
            {apps.data.map((x) => (
              <AppRow key={x.id} app={x} now={now} path={pathOf({ projectId: x.projectId, taskId: x.taskId, jobId: x.id })} initiallyOpen={hash === `#${x.id}`} />
            ))}
          </ul>
        </>
      )}
      {!rows.length && (schedule ? <Empty title="No runs" detail="Its runs show here once it has run." /> : <Empty title="No tasks yet" detail="Start one from Home or New task." />)}
      {GROUPS.map(({ state, title }) => {
        const group = rows.filter((r) => groupOf(r) === state);
        return group.length ? (
          <section key={state} aria-label={title}>
            <SectionTitle>
              {title} · {group.length}
            </SectionTitle>
            <ul>
              {group.map((r) => (
                <TaskRow key={r.task.id} row={r} project={projectNameOf(projects.data, r.task.projectId)} activity={activity.data} apps={apps.data ?? []} now={now} />
              ))}
            </ul>
          </section>
        ) : null;
      })}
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
  const by = params.get("by") === "project" ? "project" : "state";
  const schedule = params.get("schedule");
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules, enabled: !!schedule });
  const title = schedules.data?.find((w) => w.id === schedule)?.title;
  return (
    <div className="flex flex-col">
      <PageHeader title="Tasks">
        <SearchButton />
        <Link {...newTaskLink()} aria-label="New task" className="press inline-flex size-9 items-center justify-center rounded-1 border border-rule-strong bg-raised text-ink">
          <SquarePen size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      </PageHeader>
      <PageBody>
        {schedule ? (
          <p className="mb-4 flex min-w-0 items-baseline gap-2 text-3">
            <span className="min-w-0 truncate text-ink">Runs of {title ?? "a deleted schedule"}</span>
            <Link to="/tasks" replace className="shrink-0 text-2 text-ink-2 underline underline-offset-2">
              All tasks
            </Link>
          </p>
        ) : (
          <div className="mb-4">
            <Tabs
              value={by}
              onChange={(v) => setParams(v === "project" ? { by: "project" } : {}, { replace: true })}
              options={[
                { value: "state", label: "By state" },
                { value: "project", label: "By project" },
              ]}
            />
          </div>
        )}
        {schedule || by === "state" ? <ByState schedule={schedule} /> : <ProjectTree className="-mx-3 pb-6" focus={params.get("project")} />}
      </PageBody>
    </div>
  );
}
