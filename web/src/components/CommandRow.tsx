// A background command running now: the command, how long it has run, where it was started, its output and Stop.
import { Link, type To } from "react-router";
import type { JobSummary } from "@cortex/shared";
import { duration } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { callLink } from "../lib/threadScroll.ts";
import { Clamp } from "./Clamp.tsx";
import { Words } from "./CopyButton.tsx";
import { JobControls } from "./JobLog.tsx";

export function CommandRow({ job, from = callLink(job.taskId, job.id) }: { job: JobSummary; from?: To }) {
  const now = useNow(true);
  return (
    <li className="py-1.5">
      <Clamp lines={2} className="font-mono text-1 break-words text-ink-2">
        <Words>{job.command}</Words>
      </Clamp>
      <JobControls id={job.id} running>
        <span className="text-1 text-ink-3 tabular-nums">{duration(now - job.startedAt)}</span>
        <Link to={from} className="text-1 text-ink-2 underline underline-offset-2">
          Show in conversation
        </Link>
      </JobControls>
    </li>
  );
}
