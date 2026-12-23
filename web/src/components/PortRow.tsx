// A port a task opened in the box: the address it opens at, Keep as app and Stop while its process runs.
import type { AppSummary, JobSummary, ListenerSummary } from "@cortex/shared";
import { AppAddress } from "./AppRow.tsx";
import { OpenAsApp } from "./OpenAsApp.tsx";
import { StopButton } from "./JobLog.tsx";
import { loopback } from "../lib/ports.ts";
import { Clamp } from "./Clamp.tsx";

/** A port a task opened in the box, with the address it opens at: its app's, or its own for as long as the process runs. */
export function PortRow({ l, jobs, apps }: { l: ListenerSummary; jobs: JobSummary[]; apps: AppSummary[] }) {
  const job = l.jobId ? jobs.find((j) => j.id === l.jobId) : undefined;
  const app = job?.name ? apps.find((a) => a.id === job.id && a.port === l.port) : undefined;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1">
      <span className="font-mono text-2 text-ink tabular-nums">port {l.port}</span>
      <span className="min-w-0 flex-1 basis-48">
        {app ? (
          <a href={`#${app.id}`} className="block truncate text-3 text-ink underline-offset-2 hover:underline">
            {app.name}
          </a>
        ) : (
          job && (
            <Clamp lines={2} className="font-mono text-1 break-words text-ink-2">
              {job.command}
            </Clamp>
          )
        )}
        <AppAddress url={app ? app.url : l.url} className="block" />
        {!app && loopback(l) && <span className="block text-2 text-signal-ink">Listens on {l.address} only; listen on 0.0.0.0 to open it.</span>}
      </span>
      {job?.state === "running" && !job.name && <OpenAsApp jobId={job.id} port={l.port} address={l.address} title={job.taskTitle} />}
      {job?.state === "running" && !job.name && <StopButton ids={[job.id]} job />}
    </li>
  );
}
