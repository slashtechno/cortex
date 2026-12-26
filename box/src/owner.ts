// The owner tag every command carries in its environment, so a process that left its command's group is still known.
import type { Owner } from "@cortex/shared";

/** The owner in the text of a `/proc/<pid>/environ`, or null when no task or app of the box at `root` started the process: two boxes on one machine must not stop each other's. */
export function ownerIn(environ: string, root: string): Owner | null {
  const vars = new Map(environ.split("\0").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const));
  const taskId = vars.get("CORTEX_TASK_ID");
  const projectId = vars.get("CORTEX_PROJECT_ID");
  const jobId = vars.get("CORTEX_JOB_ID");
  return vars.get("CORTEX_ROOT") === root && projectId && (taskId || jobId) ? { projectId, ...(taskId ? { taskId } : {}), ...(jobId ? { jobId } : {}) } : null;
}
