// One live line describing what a RUNNING session is doing, derived from the same events the
// transcript renders.
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { ReducerEvent } from "../lib/chatReducer/types.ts";
import type { SessionEvent } from "../lib/useSessionEvents.ts";

type Activity = { label: string; sinceTs: string };
type TimedEvent = ReducerEvent & { ts: string };

// sinceTs is when the current activity started, not the latest event's time: streaming deltas
// land a fresh event per chunk, so anchoring to the tail would reset the counter every chunk.
export function describeActivity(events: TimedEvent[]): Activity | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i].payload;
    // Walking back from the tail, a tool.result would already have ended the walk, so a tool.call reached here has no result.
    if (p.type === "tool.call") return { label: `Calling \`${p.toolName}\``, sinceTs: events[i].ts };
    if (p.type === "assistant.reasoning_delta" || p.type === "assistant.delta") {
      // Start of this contiguous streak of the same delta type.
      let start = i;
      while (start > 0 && events[start - 1].payload.type === p.type) start--;
      return { label: p.type === "assistant.reasoning_delta" ? "Thinking" : "Writing", sinceTs: events[start].ts };
    }
    if (p.type === "assistant.message" || p.type === "assistant.reasoning" || p.type === "tool.result") return null;
    if (p.type === "user.message") return { label: "Thinking", sinceTs: events[i].ts };
  }
  return null;
}

// Counts from the activity's own start, so a reload mid-run shows the real elapsed time.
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
  // The elapsed counter re-renders every second; the memo keeps describeActivity() to once per new event.
  const activity = useMemo(() => (running ? describeActivity(events) : null), [events, running]);
  const label = activity?.label ?? null;
  const seconds = useElapsedSeconds(activity?.sinceTs);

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
