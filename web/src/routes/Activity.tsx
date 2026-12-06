// Activity: apps, what runs now (runs, jobs and listening ports, each with its owner) and a timeline of recent runs.
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { ChevronRight, ExternalLink, Square, TriangleAlert } from "lucide-react";
import type { AppSummary, JobState, JobSummary, ListenerSummary, RunSummary, Settings } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago, duration } from "../lib/format.ts";
import { useOwnership } from "../lib/ownership.ts";
import { StatusGlyph, stateOf, type State } from "../components/Status.tsx";
import { Disclosure } from "../components/ToolLine.tsx";
import { JobLogTail } from "../components/JobLog.tsx";
import { AppRow, openApp } from "../components/AppRow.tsx";
import { Button } from "../components/Form.tsx";
import { OpenAsApp } from "../components/OpenAsApp.tsx";
import { useToast } from "../components/Toaster.tsx";
import { Empty, PageBody, PageHeader, SectionTitle } from "../components/Page.tsx";
import { TasksTabs } from "./Tasks.tsx";

/** The current time, every second while something on screen is running. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const JOB_STATE: Record<JobState, State> = { running: "running", done: "done", failed: "failed", stopped: "idle", lost: "failed" };
const JOB_WORD: Record<JobState, string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped", lost: "Lost" };
const TRIGGER: Record<RunSummary["trigger"], string> = { message: "message", wake: "wake", job: "job ended", child: "child task", action: "approval", resume: "resumed" };

function StopButton({ id, label = "Stop" }: { id: string; label?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api.stopJob(id);
          await qc.invalidateQueries({ queryKey: ["activity"] });
        } catch (e) {
          toast.add({ title: "Stop failed", description: e instanceof Error ? e.message : String(e), type: "error" });
        } finally {
          setBusy(false);
        }
      }}
      className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2 disabled:opacity-50"
    >
      <Square size={14} strokeWidth={1.75} aria-hidden /> {busy ? "Stopping" : label}
    </button>
  );
}

export function JobRow({ job, now, limits, path, initiallyOpen = false }: { job: JobSummary; now: number; limits?: Settings; path: string; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const ms = (job.finishedAt ?? now) - job.startedAt;
  const warnings = [
    limits && job.state === "running" && ms > limits.jobMinutes * 60_000 && `${limits.jobMinutes} min runtime`,
    limits && job.logBytes > limits.jobLogMb * 1_000_000 && `${limits.jobLogMb} MB log`,
  ].filter(Boolean);
  return (
    <li id={job.id} className="scroll-mt-16 border-b border-rule py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-1 px-1.5 py-1 text-left">
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
          <StatusGlyph state={JOB_STATE[job.state]} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-mono text-2 text-ink">{job.command}</span>
            <span className="block truncate font-mono text-1 text-ink-3">{path}</span>
          </span>
        </button>
        <span className="font-mono text-1 text-ink-3 tabular-nums">
          {JOB_WORD[job.state]}
          {job.exitCode !== null && job.state !== "running" && ` · exit ${job.exitCode}`} · {duration(ms)}
        </span>
        {job.state === "running" && <StopButton id={job.id} />}
      </div>
      {warnings.length > 0 && (
        <p className="mt-1 flex items-center gap-1.5 pl-6 text-2 text-signal-ink">
          <TriangleAlert size={14} strokeWidth={1.75} aria-hidden /> Past the recommended {warnings.join(" and ")}
        </p>
      )}
      <Disclosure open={open} id={`${job.id}-log`}>
        <div className="pb-1 pl-6">{open && <JobLogTail id={job.id} running={job.state === "running"} />}</div>
      </Disclosure>
    </li>
  );
}

export function RunRow({ run, now, path }: { run: RunSummary; now: number; path: string }) {
  const live = run.status === "running" || run.status === "queued" || run.status === "parked";
  // The title is on the line above, so the path stops at what holds the task.
  const title = run.taskTitle || "Untitled";
  const where = path.endsWith(` / ${title}`) ? path.slice(0, -(title.length + 3)) : path;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-rule py-2">
      <Link to={`/t/${run.taskId}`} className="press -mx-1.5 flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-1 px-1.5 py-1">
        <StatusGlyph state={stateOf(run.status)} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-3">{run.taskTitle || "Untitled"}</span>
          <span className="block truncate font-mono text-1 text-ink-3">{where}</span>
        </span>
      </Link>
      <span className="font-mono text-1 text-ink-3 tabular-nums">
        {TRIGGER[run.trigger] ?? run.trigger} · {live ? duration(now - run.createdAt) : ago(run.createdAt, now)} · {run.tokensIn + run.tokensOut} tokens
      </span>
    </li>
  );
}

/** A port a task opened in the box: an app opens at its own address, any other port is reachable only inside the box. */
export function PortRow({ l, jobs, apps, path }: { l: ListenerSummary; jobs: JobSummary[]; apps: AppSummary[]; path: string }) {
  const toast = useToast();
  const job = l.jobId ? jobs.find((j) => j.id === l.jobId) : undefined;
  const app = job?.name ? apps.find((a) => a.id === job.id && a.port === l.port) : undefined;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-rule py-2">
      <span className="w-16 font-mono text-3 text-ink tabular-nums">{l.port}</span>
      <span className="min-w-0 flex-1 basis-48">
        {app ? (
          <a href={`#${app.id}`} className="block truncate text-3 text-ink underline-offset-2 hover:underline">
            {app.name}
          </a>
        ) : (
          job && (
            <a href={`#${job.id}`} className="block truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline">
              {job.command}
            </a>
          )
        )}
        <span className="block truncate font-mono text-1 text-ink-3">{path}</span>
        {app ? (
          <span className="block truncate font-mono text-1 text-ink-2">{app.url ?? "No app address from here. Settings, Access shows how apps open."}</span>
        ) : (
          <span className="block text-2 text-ink-3">Only reachable inside the box. Keep it as an app to open it.</span>
        )}
      </span>
      {app?.url && app.state === "running" && (
        <Button
          variant="primary"
          className="h-8 px-3 text-2"
          onClick={() => openApp(app.id).catch((e) => toast.add({ title: "Open failed", description: e instanceof Error ? e.message : String(e), type: "error" }))}
        >
          <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open
        </Button>
      )}
      {job?.state === "running" && !job.name && <OpenAsApp jobId={job.id} port={l.port} address={l.address} title={job.taskTitle} />}
      {job?.state === "running" && !job.name && <StopButton id={job.id} />}
    </li>
  );
}

export function Activity() {
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const pathOf = useOwnership();
  const { hash } = useLocation();
  const a = activity.data;
  // Apps have their own section.
  const running = a?.jobs.filter((j) => j.state === "running" && !j.name) ?? [];
  const ended = a?.jobs.filter((j) => j.state !== "running" && !j.name) ?? [];
  const now = useNow(!!a && (a.live.length > 0 || running.length > 0 || !!apps.data?.some((x) => x.state === "running")));
  const limits = settings.data?.values;
  const job = (j: JobSummary) => <JobRow key={j.id} job={j} now={now} limits={limits} path={pathOf({ projectId: j.projectId, taskId: j.taskId, jobId: j.id })} initiallyOpen={hash === `#${j.id}`} />;

  useEffect(() => {
    if (hash && a) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [hash, a]);

  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Activity">
        <TasksTabs value="activity" />
      </PageHeader>
      <PageBody>
        {activity.error && (
          <p role="alert" className="mb-4 text-2 text-fail">
            {activity.error.message}
          </p>
        )}
        {!a ? (
          !activity.error && <p className="text-2 text-ink-3">Loading</p>
        ) : (
          <>
            {(!!apps.data?.length || !!apps.error) && (
              <>
                <SectionTitle>apps</SectionTitle>
                {apps.error && (
                  <p role="alert" className="text-2 text-fail">
                    {apps.error.message}
                  </p>
                )}
                <ul>
                  {apps.data?.map((x) => (
                    <AppRow key={x.id} app={x} now={now} path={pathOf({ projectId: x.projectId, taskId: x.taskId, jobId: x.id })} initiallyOpen={hash === `#${x.id}`} />
                  ))}
                </ul>
              </>
            )}

            <SectionTitle>running now</SectionTitle>
            {a.live.length + running.length === 0 ? (
              <Empty className="py-6" title="Nothing is running" detail="Runs and background jobs show here while they work." />
            ) : (
              <ul>
                {a.live.map((r) => (
                  <RunRow key={r.id} run={r} now={now} path={pathOf({ projectId: r.projectId, taskId: r.taskId })} />
                ))}
                {running.map(job)}
              </ul>
            )}

            <SectionTitle>ports</SectionTitle>
            {a.listenersError && (
              <p role="alert" className="text-2 text-fail">
                {a.listenersError}
              </p>
            )}
            {a.listeners.length === 0 && !a.listenersError ? (
              <p className="py-2 text-2 text-ink-3">No task has a port open.</p>
            ) : (
              <ul>
                {a.listeners.map((l) => (
                  <PortRow key={`${l.address}:${l.port}`} l={l} jobs={a.jobs} apps={apps.data ?? []} path={pathOf({ taskId: l.taskId, jobId: l.jobId })} />
                ))}
              </ul>
            )}

            {ended.length > 0 && (
              <>
                <SectionTitle>ended jobs</SectionTitle>
                <ul>{ended.map(job)}</ul>
              </>
            )}

            <SectionTitle>recent runs</SectionTitle>
            {a.recent.length === 0 ? (
              <p className="py-2 text-2 text-ink-3">No runs yet.</p>
            ) : (
              <ul>
                {a.recent.map((r) => (
                  <RunRow key={r.id} run={r} now={now} path={pathOf({ projectId: r.projectId, taskId: r.taskId })} />
                ))}
              </ul>
            )}
          </>
        )}
      </PageBody>
    </div>
  );
}
