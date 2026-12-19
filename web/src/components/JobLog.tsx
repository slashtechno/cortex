import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Square } from "lucide-react";
import type { JobState } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { cn } from "../lib/cn.ts";
import { Block } from "./ToolLine.tsx";
import { useToast } from "./Toaster.tsx";
import { errorText, FormError } from "./Form.tsx";
import { Loading } from "./Page.tsx";

export const JOB_WORD: Record<JobState, string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped", lost: "Lost" };

export function JobLogTail({ id, running }: { id: string; running: boolean }) {
  const log = useQuery({ queryKey: ["activity", "log", id], queryFn: () => api.jobLog(id), refetchInterval: running ? 2000 : false });
  if (log.error) return <FormError error={log.error} className="mt-2" />;
  if (!log.data) return <Loading className="mt-2" />;
  return <Block label={log.data.from > 0 ? `log · last ${bytes(log.data.size - log.data.from)} of ${bytes(log.data.size)}` : "log"}>{log.data.text || "(no output yet)"}</Block>;
}

/** Stops a job, or with `task`, a task's run, such as a child task's. */
export function StopButton({ id, small, task }: { id: string; small?: boolean; task?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const stop = useMutation({
    mutationFn: async () => {
      await (task ? api.stop(id) : api.stopJob(id));
      await qc.invalidateQueries({ queryKey: [task ? "tasks" : "activity"] });
    },
    onError: (e) => toast.add({ title: "Stop failed", description: errorText(e), type: "error" }),
  });
  return (
    <button
      type="button"
      disabled={stop.isPending}
      onClick={() => stop.mutate()}
      className={cn("press inline-flex shrink-0 items-center gap-1.5 rounded-1 text-ink-2 disabled:opacity-50", small ? "h-6 px-1.5 text-1 pointer-coarse:h-8" : "h-8 px-2.5 text-2")}
    >
      <Square size={14} strokeWidth={1.75} aria-hidden /> {stop.isPending ? "Stopping" : "Stop"}
    </button>
  );
}
