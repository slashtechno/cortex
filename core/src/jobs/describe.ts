// A job in words and as a status: what its notice and the job tool say about how it ran and ended.
import type { JobStatus } from "@cortex/shared";
import type { Job } from "../store/index.ts";

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

export const statusOf = (j: Job, now: number): JobStatus => ({ id: j.id, state: j.state, exitCode: j.exitCode, ms: (j.finishedAt ?? now) - j.startedAt });

export function describe(j: Job, now: number): string {
  const ran = seconds((j.finishedAt ?? now) - j.startedAt);
  switch (j.state) {
    case "running":
      return `Job ${j.id} is running (${ran} so far).`;
    case "done":
      return `Job ${j.id} finished with exit code 0 after ${ran}.`;
    case "failed":
      return `Job ${j.id} failed with exit code ${j.exitCode} after ${ran}.`;
    case "stopped":
      if (j.stopReason === "expired") return `App ${j.name ?? j.id} (job ${j.id}) was stopped when its time ran out, after ${ran}.`;
      return `Job ${j.id} was stopped ${j.stopReason === "user" ? "by the user" : ""} after ${ran}.`.replace("  ", " ");
    case "lost":
      return `Job ${j.id} ended after about ${ran} without an exit code (the box restarted, or the process was killed).`;
  }
}
