// The owner tag every command carries in its environment, so it survives a daemon restart.
import type { Owner } from "@cortex/shared";

/** The owner in the text of a `/proc/<pid>/environ`, or null when no task started the process. */
export function ownerIn(environ: string): Owner | null {
  const vars = new Map(environ.split("\0").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const));
  const taskId = vars.get("CORTEX_TASK_ID");
  const projectId = vars.get("CORTEX_PROJECT_ID");
  const jobId = vars.get("CORTEX_JOB_ID");
  return taskId && projectId ? { taskId, projectId, ...(jobId ? { jobId } : {}) } : null;
}
