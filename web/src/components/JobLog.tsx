// The tail of a job's log, polled while it runs.
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { Block } from "./ToolLine.tsx";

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
