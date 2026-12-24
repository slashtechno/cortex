// A background job's output, and Stop for jobs and runs.
import { useId, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleStop } from "lucide-react";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { Block } from "./log/CodeBlock.tsx";
import { Disclosure, FoldButton } from "./Fold.tsx";
import { useToast } from "./Toaster.tsx";
import { Button } from "./Form.tsx";
import { LoadState } from "./Page.tsx";

export function JobLogTail({ id, running }: { id: string; running: boolean }) {
  const log = useQuery({ queryKey: ["jobs", "log", id], queryFn: () => api.jobLog(id), refetchInterval: running ? 2000 : false });
  const d = log.data;
  return (
    <>
      <LoadState of={log} className="mt-2" />
      {d && <Block label={d.from > 0 ? `output · last ${bytes(d.size - d.from)} of ${bytes(d.size)}` : "output"}>{d.text || "(no output yet)"}</Block>}
    </>
  );
}

type Stops = { ids: string[]; job?: boolean };

/** Stops tasks' runs together, or with `job`, background jobs; a failure is a toast. */
export function useStop({ ids, job }: Stops) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async () => {
      await Promise.all(ids.map((id): Promise<unknown> => (job ? api.stopJob(id) : api.stop(id))));
      await qc.invalidateQueries({ queryKey: [job ? "jobs" : "tasks"] });
    },
    onError: toast.failed("Stop failed"),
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

/** A job's output on demand, and Stop while it runs; `children` sit between them. `data-job`: where a link to the job lands. */
export function JobControls({ id, running, children }: { id: string; running: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const log = useId();
  return (
    <div data-job={id}>
      <div className="flex flex-wrap items-center gap-x-3">
        <FoldButton open={open} onToggle={() => setOpen(!open)} controls={log}>
          Log
        </FoldButton>
        {children}
        {running && <StopButton ids={[id]} job />}
      </div>
      <Disclosure open={open} id={log}>
        {open && <JobLogTail id={id} running={running} />}
      </Disclosure>
    </div>
  );
}
