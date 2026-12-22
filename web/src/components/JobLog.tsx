// A background job's output, and Stop for jobs and runs.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleStop } from "lucide-react";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { Block } from "./log/CodeBlock.tsx";
import { useToast } from "./Toaster.tsx";
import { Button, errorText, FormError } from "./Form.tsx";
import { Loading } from "./Page.tsx";

export function JobLogTail({ id, running }: { id: string; running: boolean }) {
  const log = useQuery({ queryKey: ["activity", "log", id], queryFn: () => api.jobLog(id), refetchInterval: running ? 2000 : false });
  if (log.error) return <FormError error={log.error} className="mt-2" />;
  if (!log.data) return <Loading className="mt-2" />;
  return <Block label={log.data.from > 0 ? `output · last ${bytes(log.data.size - log.data.from)} of ${bytes(log.data.size)}` : "output"}>{log.data.text || "(no output yet)"}</Block>;
}

type Stops = { ids: string[]; job?: boolean };

/** Stops tasks' runs together, or with `job`, background jobs; a failure is a toast. */
export function useStop({ ids, job }: Stops) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async () => {
      await Promise.all(ids.map((id): Promise<unknown> => (job ? api.stopJob(id) : api.stop(id))));
      await qc.invalidateQueries({ queryKey: [job ? "activity" : "tasks"] });
    },
    onError: (e) => toast.add({ title: "Stop failed", description: errorText(e), type: "error" }),
  });
}

export function StopButton({ title, ...o }: Stops & { title?: string }) {
  const stop = useStop(o);
  return (
    <Button variant="quiet" size="sm" className="font-sans" title={title} disabled={stop.isPending} onClick={() => stop.mutate()}>
      <CircleStop size={14} strokeWidth={1.75} aria-hidden /> {stop.isPending ? "Stopping" : "Stop"}
    </Button>
  );
}
