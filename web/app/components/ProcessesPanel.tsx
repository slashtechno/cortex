// Human-facing counterpart to tools/processes.ts's list_processes/kill_process — previously a
// process the agent started with spawn_process (the "outlive the turn" primitive) could only be
// seen or killed by asking the agent to do it; there was no route or UI for a person to do
// either directly. Refetches on toggle-open and after each new event (same refreshKey convention
// as FilesPanel), so a process the agent just spawned shows up without a manual refresh.
import { useEffect, useState } from "react";
import { Square } from "lucide-react";
import { Skeleton } from "./ui/skeleton.tsx";
import { cn } from "../lib/cn.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface ProcessRecord {
  id: string;
  pid: number;
  command: string;
  startedAt: string;
  endedAt: string | null;
}

export function ProcessesPanel({ sessionId, refreshKey }: { sessionId: string; refreshKey: unknown }) {
  const [processes, setProcesses] = useState<ProcessRecord[] | null>(null);
  const [killingId, setKillingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  function refresh() {
    // credentials: "include" — required in dev, where web's Vite server talks to app directly
    // and is genuinely cross-origin, or the session cookie never reaches this request and every
    // fetch here 401s (production's same-origin Caddy proxy sends cookies by default either way,
    // so this only ever bites local dev — see CLAUDE.md's gotcha on this exact pattern).
    fetch(`${API_URL}/api/sessions/${sessionId}/processes`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { processes: [] }))
      .then((data: { processes: ProcessRecord[] }) => setProcesses(data.processes))
      .catch(() => setProcesses([]));
  }

  useEffect(refresh, [sessionId, refreshKey]);

  async function kill(id: string) {
    setKillingId(id);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/sessions/${sessionId}/processes/${id}/kill`, {
        method: "POST",
        credentials: "include",
      });
      if (res.ok) {
        const body = (await res.json()) as { killed: boolean };
        if (!body.killed) setError("Could not kill — it may have already stopped.");
      } else {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "failed to kill the process");
      }
      refresh();
    } finally {
      setKillingId(null);
    }
  }

  if (processes === null)
    return (
      <div className="flex flex-col gap-1 p-2">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-7 w-3/4" />
      </div>
    );
  if (processes.length === 0)
    return <p className="p-3 text-xs text-muted-foreground">No background processes in this session yet.</p>;

  return (
    <div className="flex max-h-96 flex-col gap-1 overflow-y-auto p-2">
      {error && <p className="px-1 text-xs text-destructive">{error}</p>}
      {processes.map((p) => {
        const running = !p.endedAt;
        return (
          <div
            key={p.id}
            className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5 text-xs"
          >
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-mono">{p.command}</span>
              <span className="text-muted-foreground">
                pid {p.pid} · {running ? "running" : `ended ${new Date(p.endedAt!).toLocaleString()}`}
              </span>
            </div>
            {running && (
              <button
                type="button"
                title="Kill this process"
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
      })}
    </div>
  );
}
