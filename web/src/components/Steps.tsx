// A turn's finished work folds into one line, "3 steps · bash, write · 4.2s": its calls and the reasoning between them.
import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { TaskItem, ToolItem } from "@cortex/shared";
import { duration } from "../lib/format.ts";
import { Entry, Measure } from "./Entry.tsx";
import { Disclosure, ToolLine } from "./ToolLine.tsx";

/** A call, or a step that only reasoned before the next call. */
export type Step = ToolItem | Extract<TaskItem, { kind: "assistant" }>;

/** The model's reasoning for a step, folded under one line. */
export function Reasoning({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mb-1">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="press -mx-1.5 flex items-center gap-1.5 rounded-1 px-1.5 text-2 text-ink-3">
        <ChevronRight size={12} strokeWidth={1.75} aria-hidden className={cn("transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        Reasoning
      </button>
      <Disclosure open={open} id={id}>
        <p className="mt-1 border-l border-rule pl-3 text-2 whitespace-pre-wrap text-ink-3">{text}</p>
      </Disclosure>
    </div>
  );
}

export function Steps({ items }: { items: Step[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const calls = items.filter((i): i is ToolItem => i.kind === "tool");
  // A call refused before it ran, then made right by the same tool, reads as retried; anything that ran and failed stays failed.
  const recovered = (i: ToolItem, n: number) => (i.output ?? "").startsWith("NOT RUN:") && calls.slice(n + 1).some((j) => j.tool === i.tool && j.state === "ok");
  const failed = calls.filter((i, n) => i.state === "error" && !recovered(i, n)).length;
  const retried = calls.filter((i, n) => i.state === "error" && recovered(i, n)).length;
  const starts = calls.flatMap((i) => (i.startedAt ? [i.startedAt] : []));
  const ends = calls.flatMap((i) => (i.finishedAt ? [i.finishedAt] : []));
  const span = starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : 0;
  return (
    <Entry state={failed ? "failed" : "done"} className="[&>div:last-child]:pb-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="press -mx-1.5 flex min-h-[calc(var(--row)-8px)] w-[calc(100%+0.75rem)] items-center gap-2 rounded-1 px-1.5 text-left text-2"
      >
        <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-ink-2">
          {calls.length === 1 ? "1 step" : `${calls.length} steps`}
          {failed > 0 && <span className="text-fail"> · {failed} failed</span>}
          {retried > 0 && <span className="text-ink-3"> · {retried} retried</span>}
          <span className="text-ink-3"> · {[...new Set(calls.map((i) => i.tool))].join(", ")}</span>
        </span>
        {span >= 1000 && <Measure>{duration(span)}</Measure>}
      </button>
      <Disclosure open={open} id={id}>
        <div className="border-l border-rule pl-3">
          {items.map((i) => (i.kind === "tool" ? <ToolLine key={i.callId} item={i} bare /> : i.thinking?.trim() ? <Reasoning key={i.seq} text={i.thinking} /> : null))}
        </div>
      </Disclosure>
    </Entry>
  );
}
