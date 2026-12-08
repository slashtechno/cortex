// Tasks that match a search, as a listbox driven from a text field elsewhere (the palette's or the composer's).
import { useEffect } from "react";
import { MessageSquare } from "lucide-react";
import { byMeaningOnly, type TaskHit } from "@cortex/shared";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { Snippet } from "./Snippet.tsx";

/** The id the text field names in aria-activedescendant for the highlighted row. */
export const hitId = (listId: string, i: number) => `${listId}-${i}`;

/** `active` is the highlighted row, which follows the pointer; a row is picked by click or by the field's Enter. */
export function TaskHits({
  id,
  hits,
  active,
  onActive,
  onPick,
  className,
}: {
  id: string;
  hits: TaskHit[];
  active: number;
  onActive: (i: number) => void;
  onPick: (h: TaskHit) => void;
  className?: string;
}) {
  useEffect(() => {
    document.getElementById(hitId(id, active))?.scrollIntoView({ block: "nearest" });
  }, [id, active]);
  return (
    <div role="listbox" id={id} aria-label="Tasks" className={cn("grid gap-0.5", className)}>
      {hits.map((h, i) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: keys reach the rows through the text field that owns them.
        <div
          key={h.taskId}
          id={hitId(id, i)}
          role="option"
          aria-selected={i === active}
          tabIndex={-1}
          onPointerMove={() => i !== active && onActive(i)}
          // The text field keeps focus, so typing and the arrow keys go on working.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(h)}
          className="grid cursor-default grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 rounded-1 px-2.5 py-2 aria-selected:bg-ink-wash"
        >
          <MessageSquare size={14} strokeWidth={1.75} aria-hidden className="mt-[3px] text-ink-3" />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-3 text-ink">{h.taskTitle || "Untitled"}</span>
              <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">{ago(h.at)}</span>
            </div>
            <p className="truncate font-mono text-1 text-ink-3">
              {h.projectName}
              {h.role && <> · {h.role === "user" ? "you wrote" : "reply"}</>}
              {byMeaningOnly(h) && <> · close in meaning</>}
            </p>
            {h.snippet && <Snippet text={h.snippet} className="mt-0.5" />}
          </div>
        </div>
      ))}
    </div>
  );
}
