// One live line summarizing what a RUNNING session is doing right now, derived from the same
// event stream the transcript already renders — replaces the bare spinner-on-collapsed-JSON
// (TEMP_REFACTOR_DUMP.md section 7.3). No new event type: this reads the tail of `events`,
// the same array chat.tsx already has.
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { SessionEvent } from "../lib/useSessionEvents.ts";

// sinceTs anchors to when the CURRENT activity started, not the latest event — a streaming
// assistant.delta/assistant.reasoning_delta lands a fresh event every chunk, so anchoring to the
// tail event's own ts would reset the elapsed timer to ~0 on every chunk and the counter would
// never climb (previously the actual bug here: "Thinking"/"Writing" never advanced past 0-1s,
// only the single-event "Calling `tool`" case happened to work).
function describe(events: SessionEvent[]): { label: string; sinceTs: string } | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const p = events[i].payload;
    if (p.type === "tool.call") {
      const idx = events.findIndex((e) => e.payload.type === "tool.result" && e.payload.callId === p.callId);
      if (idx === -1) return { label: `Calling \`${p.toolName}\``, sinceTs: events[i].ts };
      continue;
    }
    if (p.type === "assistant.reasoning_delta" || p.type === "assistant.delta") {
      // Walk back further to the start of this contiguous streak of the SAME delta type, so the
      // timer counts from when this turn's thinking/writing actually began, not from whichever
      // chunk happens to be last right now.
      let start = i;
      while (start > 0 && events[start - 1].payload.type === p.type) start--;
      return { label: p.type === "assistant.reasoning_delta" ? "Thinking" : "Writing", sinceTs: events[start].ts };
    }
    if (p.type === "assistant.message" || p.type === "assistant.reasoning" || p.type === "tool.result") return null;
    if (p.type === "user.message") return { label: "Thinking", sinceTs: events[i].ts };
  }
  return null;
}

// Elapsed seconds since the described activity actually started (describe()'s sinceTs), not
// since the component mounted — a reload mid-run should show the real elapsed time, not restart
// from zero.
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
  // useElapsedSeconds re-renders this component every second — without this memo, describe()'s
  // backward walk (including the O(n) findIndex for the tool.call case) would re-run every one
  // of those ticks even though `events` itself only changes when a new event actually arrives.
  const activity = useMemo(() => (running ? describe(events) : null), [events, running]);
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
