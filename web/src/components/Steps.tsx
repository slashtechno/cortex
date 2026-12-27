// A turn's finished work folds into one line, "Edited 2 files and ran 3 commands · 4.2s": its calls and the reasoning between them.
import { useId, useState } from "react";
import { useLocation } from "react-router";
import { cn } from "../lib/cn.ts";
import { NOT_RUN, type TaskItem, type ToolItem } from "@cortex/shared";
import { duration } from "../lib/format.ts";
import { summarize } from "../lib/toolView.ts";
import { Entry, Measure } from "./Entry.tsx";
import { foldRow, ToolLine, toolState } from "./ToolLine.tsx";
import { Chevron, Disclosure, FoldButton } from "./Fold.tsx";

/** A call, or a step that only reasoned before the next call. */
export type Step = ToolItem | Extract<TaskItem, { kind: "assistant" }>;

/** The model's reasoning for a step, folded under one line. */
export function Reasoning({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mb-1">
      <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id}>
        Reasoning
      </FoldButton>
      <Disclosure open={open} id={id}>
        <p className="mt-1 border-l border-rule pl-3 text-2 whitespace-pre-wrap text-ink-3">{text}</p>
      </Disclosure>
    </div>
  );
}

/** `linked`: a link points at one of its items. */
export function Steps({ items, linked }: { items: Step[]; linked: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const calls = items.filter((i): i is ToolItem => i.kind === "tool");
  // Opened once per navigation, so it can be closed again.
  const { key } = useLocation();
  const [followed, setFollowed] = useState<string | null>(null);
  if (linked && followed !== key) {
    setFollowed(key);
    setOpen(true);
  }
  // A call refused before it ran did nothing, so it is counted apart: as retried when the same tool then worked.
  const refused = (i: ToolItem) => i.state === "error" && (i.output ?? "").startsWith(NOT_RUN);
  const retried = calls.filter((i, n) => refused(i) && calls.slice(n + 1).some((j) => j.tool === i.tool && j.state === "ok")).length;
  const notRun = calls.filter(refused).length - retried;
  const ran = calls.filter((i) => !refused(i));
  // A call that ran but whose job or child task failed counts as failed too.
  const failed = ran.filter((i) => toolState(i) === "failed").length;
  const starts = calls.flatMap((i) => (i.startedAt ? [i.startedAt] : []));
  const ends = calls.flatMap((i) => (i.finishedAt ? [i.finishedAt] : []));
  const span = starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : 0;
  return (
    <Entry state="done" gap="xs">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={cn(foldRow, "press text-left")}>
        <Chevron open={open} size={12} className="-mr-1.5 text-ink-3" />
        {/* The counts keep their room when a narrow screen cuts the words. */}
        <span className="flex min-w-0 flex-1 whitespace-pre text-ink-2">
          <span className="truncate">{summarize(ran)}</span>
          {failed > 0 && <span className="shrink-0 text-fail"> · {failed} failed</span>}
          {retried > 0 && <span className="shrink-0 text-ink-3"> · {retried} retried</span>}
          {notRun > 0 && (
            <span className="shrink-0 text-ink-3">
              {ran.length ? " · " : ""}
              {notRun} not run
            </span>
          )}
        </span>
        {span >= 1000 && <Measure>{duration(span)}</Measure>}
      </button>
      {/* Wide enough for the rows' wash, which the fold would clip. */}
      <div className="-mr-1.5">
        <Disclosure open={open} id={id}>
          <div className="border-l border-rule pr-1.5 pl-4">
            {items.map((i) => (i.kind === "tool" ? <ToolLine key={i.callId} item={i} bare /> : i.thinking?.trim() ? <Reasoning key={i.seq} text={i.thinking} /> : null))}
          </div>
        </Disclosure>
      </div>
    </Entry>
  );
}
