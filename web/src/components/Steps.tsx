// Consecutive finished tool calls fold into one line: "3 steps · 4.2s".
import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { ToolItem } from "@cortex/shared";
import { duration } from "../lib/format.ts";
import { Entry, Measure } from "./Entry.tsx";
import { Disclosure, ToolLine } from "./ToolLine.tsx";

export function Steps({ items }: { items: ToolItem[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const failed = items.filter((i) => i.state === "error").length;
  const starts = items.flatMap((i) => (i.startedAt ? [i.startedAt] : []));
  const ends = items.flatMap((i) => (i.finishedAt ? [i.finishedAt] : []));
  const span = starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : 0;
  return (
    <Entry state={failed ? "failed" : "done"} className="[&>div:last-child]:pb-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="press -mx-1.5 flex min-h-[calc(var(--row)-8px)] w-[calc(100%+0.75rem)] items-center gap-2 rounded-1 px-1.5 text-left font-mono text-2"
      >
        <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-ink-2">
          {items.length} steps
          {failed > 0 && <span className="text-fail"> · {failed} failed</span>}
          <span className="text-ink-3"> · {[...new Set(items.map((i) => i.tool))].join(", ")}</span>
        </span>
        <Measure>{duration(span)}</Measure>
      </button>
      <Disclosure open={open} id={id}>
        <div className="border-l border-rule pl-3">
          {items.map((i) => (
            <ToolLine key={i.callId} item={i} bare />
          ))}
        </div>
      </Disclosure>
    </Entry>
  );
}
