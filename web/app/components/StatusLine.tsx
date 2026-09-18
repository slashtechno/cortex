// One live line summarizing what a RUNNING session is doing right now, derived from the same
// event stream the transcript already renders — replaces the bare spinner-on-collapsed-JSON
// (TEMP_REFACTOR_DUMP.md section 7.3). No new event type: this reads the tail of `events`,
// the same array chat.tsx already has.
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { SessionEvent } from "../lib/useSessionEvents.ts";

function describe(events: SessionEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i].payload;
    if (p.type === "tool.call") {
      const idx = events.findIndex((e) => e.payload.type === "tool.result" && e.payload.callId === p.callId);
      if (idx === -1) return `Calling \`${p.toolName}\``;
      continue;
    }
    if (p.type === "assistant.reasoning_delta") return "Thinking";
    if (p.type === "assistant.delta") return "Writing";
    if (p.type === "assistant.message" || p.type === "assistant.reasoning" || p.type === "tool.result") return null;
    if (p.type === "user.message") return "Thinking";
  }
  return null;
}

// Elapsed seconds since the described activity's own event landed, not since the component
// mounted — a reload mid-run should show the real elapsed time, not restart from zero.
function useElapsedSeconds(sinceTs: string | undefined) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!sinceTs) return;
    const start = new Date(sinceTs).getTime();
    const tick = () => setSeconds(Math.max(0, Math.round((Date.now() - start) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sinceTs]);
  return seconds;
}

export function StatusLine({ events, running }: { events: SessionEvent[]; running: boolean }) {
  const label = running ? describe(events) : null;
  const lastEvent = events[events.length - 1];
  const seconds = useElapsedSeconds(label ? lastEvent?.ts : undefined);

  if (!label) return null;
  return (
    <div className="flex items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground">
      <Loader2 className="size-3 animate-spin" />
      <span>
        {label} · {seconds}s
      </span>
    </div>
  );
}
