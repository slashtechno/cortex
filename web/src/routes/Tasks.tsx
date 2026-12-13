// Tasks: every task by state (with the apps, ports and jobs each one runs) or by project.
import { Link, useLocation, useSearchParams } from "react-router";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { SquarePen } from "lucide-react";
import { runState, STATE_WORD, type Activity, type AppSummary, type State, type TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { newTaskLink } from "../lib/nav.ts";
import { projectLabel, useOwnership, useProjects, useTasks } from "../lib/ownership.ts";
import { AppRow } from "../components/AppRow.tsx";
import { FormError } from "../components/Form.tsx";
import { Empty, PageBody, PageHeader, SectionTitle, Tabs } from "../components/Page.tsx";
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
// Done and idle share Recent: both are finished for now.
const groupOf = (t: TaskSummary): State => (runState(t.status) === "idle" ? "done" : runState(t.status));

function TaskRow({ task: t, project, activity, apps, now }: { task: TaskSummary; project: string | null; activity: Activity | undefined; apps: AppSummary[]; now: number }) {
  const state = runState(t.status);
  const ports = activity?.listeners.filter((l) => l.taskId === t.id) ?? [];
  const jobs = activity?.jobs.filter((j) => j.taskId === t.id && j.state === "running" && !j.name).length ?? 0;
  return (
    <li className="border-b border-rule py-1.5">
      <Link to={`/t/${t.id}`} className="press -mx-1.5 flex min-w-0 items-center gap-2 rounded-1 px-1.5 py-1">
        <StatusGlyph state={state} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-3 text-ink">{t.title || "Untitled"}</span>
        {jobs > 0 && <span className="shrink-0 rounded-1 bg-ink-wash px-1.5 text-1 text-ink-2">{jobs === 1 ? "1 job" : `${jobs} jobs`}</span>}
        <span className="shrink-0 text-2 text-ink-3 tabular-nums">{ago(t.updatedAt, now)}</span>
      </Link>
      {project && <p className="truncate pl-6 text-2 text-ink-3">{project}</p>}
      {ports.length > 0 && (
        <ul className="pl-6">
          {ports.map((l) => (
            <PortRow key={`${l.address}:${l.port}`} l={l} jobs={activity!.jobs} apps={apps} />
          ))}
        </ul>
      )}
    </li>
  );
}

function ByState() {
  const tasks = useTasks();
  const projects = useProjects();
  // Ports and jobs change without a task event, so they are read again while the page is open.
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  const pathOf = useOwnership();
  const { hash } = useLocation();
  const now = Date.now();
  useEffect(() => {
    if (hash && apps.data) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [hash, apps.data]);
  const projectOf = (t: TaskSummary) => {
    const p = projects.data?.find((x) => x.id === t.projectId);
    return p && !p.isHome ? projectLabel(p) : null;
  };
  // Children show inside their parent's task.
  const all = (tasks.data ?? []).filter((t) => !t.parentId).sort((a, b) => b.updatedAt - a.updatedAt);
  if (tasks.error) return <FormError error={tasks.error} />;
  if (!tasks.data) return <p className="text-2 text-ink-3">Loading</p>;
  return (
    <>
      <FormError error={activity.error ?? apps.error} className="mb-4" />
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
      {!all.length && <Empty title="No tasks yet" detail="Start one from Home or New task." />}
      {GROUPS.map(({ state, title }) => {
        const group = all.filter((t) => groupOf(t) === state);
        return group.length ? (
          <section key={state} aria-label={title} className="mt-6 first:mt-0">
            <SectionTitle>
              {title} · {group.length}
            </SectionTitle>
            <ul>
              {group.map((t) => (
                <TaskRow key={t.id} task={t} project={projectOf(t)} activity={activity.data} apps={apps.data ?? []} now={now} />
              ))}
            </ul>
          </section>
        ) : null;
      })}
    </>
  );
}

export function Tasks() {
  const [params, setParams] = useSearchParams();
  const by = params.get("by") === "project" ? "project" : "state";
  return (
    <div className="flex flex-col">
      <PageHeader title="Tasks">
        <SearchButton />
        <Link {...newTaskLink()} aria-label="New task" className="press inline-flex size-9 items-center justify-center rounded-1 border border-rule-strong bg-raised text-ink">
          <SquarePen size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      </PageHeader>
      <PageBody>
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
        {by === "state" ? <ByState /> : <ProjectTree className="-mx-3 pb-6" />}
      </PageBody>
    </div>
  );
}
