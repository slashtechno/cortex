// A job's log tail, polled while it runs, and its Stop button; shared by Activity and the task page.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Square } from "lucide-react";
import type { JobState } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { cn } from "../lib/cn.ts";
import { Block } from "./ToolLine.tsx";
import { useToast } from "./Toaster.tsx";

export const JOB_WORD: Record<JobState, string> = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped", lost: "Lost" };

export function JobLogTail({ id, running }: { id: string; running: boolean }) {
  const log = useQuery({ queryKey: ["activity", "log", id], queryFn: () => api.jobLog(id), refetchInterval: running ? 2000 : false });
  if (log.error)
    return (
      <p role="alert" className="mt-2 text-2 text-fail">
        {log.error.message}
      </p>
    );
  if (!log.data) return <p className="mt-2 text-2 text-ink-3">Loading</p>;
  return <Block label={log.data.from > 0 ? `log · last ${bytes(log.data.size - log.data.from)} of ${bytes(log.data.size)}` : "log"}>{log.data.text || "(no output yet)"}</Block>;
}

export function StopButton({ id, label = "Stop", small }: { id: string; label?: string; small?: boolean }) {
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
      className={cn("press inline-flex shrink-0 items-center gap-1.5 rounded-1 text-ink-2 disabled:opacity-50", small ? "h-6 px-1.5 text-1" : "h-8 px-2.5 text-2")}
    >
      <Square size={14} strokeWidth={1.75} aria-hidden /> {busy ? "Stopping" : label}
    </button>
  );
}
