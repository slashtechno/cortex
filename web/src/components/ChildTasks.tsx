// The child tasks of a task in a list: those at work or waiting for the user, then the finished ones behind a fold.
import { useId, useState, type ReactNode } from "react";
import type { TaskSummary } from "@cortex/shared";
import { count } from "../lib/format.ts";
import { Disclosure, FoldButton } from "./Fold.tsx";

/** `active`: whether a child shows without unfolding; `row`: draws one. */
export function ChildTasks({ tasks, active, row, className }: { tasks: TaskSummary[]; active: (t: TaskSummary) => boolean; row: (t: TaskSummary) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ended = tasks.filter((t) => !active(t));
  return (
    <>
      {tasks.filter(active).map(row)}
      {ended.length > 0 && (
        <div className={className}>
          <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id}>
            {count(ended.length, "finished child task")}
          </FoldButton>
          <Disclosure open={open} id={id}>
            {open && ended.map(row)}
          </Disclosure>
        </div>
      )}
    </>
  );
}
