import { useState } from "react";
import { Square } from "lucide-react";
import { api, extractError } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useAsyncResource } from "../lib/useAsyncResource.ts";
import { PanelList } from "./PanelList.tsx";

interface ProcessRecord {
  id: string;
  pid: number;
  command: string;
  startedAt: string;
  endedAt: string | null;
}

// Background processes the agent started with spawn_process; the person can see and kill them here.
export function ProcessesPanel({ sessionId, refreshKey }: { sessionId: string; refreshKey: unknown }) {
  const { data: processes, error: loadError, reload } = useAsyncResource(
    async (): Promise<ProcessRecord[]> => {
      const res = await api.sessions[":id"].processes.$get({ param: { id: sessionId } });
      if (!res.ok) throw new Error(await extractError(res, "Couldn't load processes."));
      return ((await res.json()) as { processes: ProcessRecord[] }).processes;
    },
    sessionId,
    refreshKey
  );
  const [killingId, setKillingId] = useState<string | null>(null);
  const [killError, setKillError] = useState("");

  async function kill(id: string) {
    setKillingId(id);
    setKillError("");
    try {
      const res = await api.sessions[":id"].processes[":processId"].kill.$post({ param: { id: sessionId, processId: id } });
      if (!res.ok) setKillError(await extractError(res, "failed to kill the process"));
      else if (!((await res.json()) as { killed: boolean }).killed) setKillError("Could not kill — it may have already stopped.");
      reload();
    } catch (err) {
      setKillError(err instanceof Error ? err.message : "failed to kill the process");
    } finally {
      setKillingId(null);
    }
  }

  return (
    <PanelList
      items={processes}
      error={killError || loadError}
      empty="No background processes in this session yet."
      getKey={(p) => p.id}
      renderItem={(p) => {
        const running = !p.endedAt;
        return (
          <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5 text-xs">
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-mono">{p.command}</span>
              <span className="text-muted-foreground">
                pid {p.pid} · {running ? "running" : `ended ${new Date(p.endedAt!).toLocaleString()}`}
              </span>
            </div>
            {running && (
              <button
                type="button"
                onClick={() => kill(p.id)}
                disabled={killingId === p.id}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-muted-foreground hover:border-destructive hover:text-destructive",
                  killingId === p.id && "opacity-50"
                )}
              >
                <Square className="size-3" />
                Kill
              </button>
            )}
          </div>
        );
      }}
    />
  );
}
