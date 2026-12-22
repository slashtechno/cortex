// Tasks that match a search, and projects first when given, as one listbox driven from a text field elsewhere (the palette's or the composer's).
import { useEffect } from "react";
import { Folder, MessageSquare } from "lucide-react";
import { byMeaningOnly, type ProjectSummary, type TaskHit } from "@cortex/shared";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { Snippet } from "./Snippet.tsx";
import { projectLabel, taskTitle, useProjects } from "../lib/ownership.ts";

/** The id the text field names in aria-activedescendant for the highlighted row. */
export const hitId = (listId: string, i: number) => `${listId}-${i}`;

const row = "grid cursor-default grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 rounded-1 px-2.5 py-2 aria-selected:bg-ink-wash";

/** `active` is the highlighted row, which follows the pointer; a row is picked by click or by the field's Enter. Projects take the first rows. */
export function TaskHits({
  id,
  hits,
  projects = [],
  active,
  onActive,
  onPick,
  onPickProject,
  className,
}: {
  id: string;
  hits: TaskHit[];
  projects?: ProjectSummary[];
  active: number;
  onActive: (i: number) => void;
  onPick: (h: TaskHit) => void;
  onPickProject?: (p: ProjectSummary) => void;
  className?: string;
}) {
  const all = useProjects().data;
  const projectOf = (h: TaskHit) => {
    const p = all?.find((x) => x.id === h.projectId);
    return p ? projectLabel(p) : h.projectName;
  };
  // Keys reach the rows through the text field that owns them, and the field keeps focus so typing and the arrow keys go on working.
  const option = (i: number, onClick: () => void) => ({
    id: hitId(id, i),
    role: "option",
    "aria-selected": i === active,
    tabIndex: -1,
    onPointerMove: () => i !== active && onActive(i),
    onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick,
    className: row,
  });
  useEffect(() => {
    document.getElementById(hitId(id, active))?.scrollIntoView({ block: "nearest" });
  }, [id, active]);
  return (
    <div role="listbox" id={id} aria-label={projects.length ? "Projects and tasks" : "Tasks"} className={cn("grid gap-0.5", className)}>
      {projects.map((p, i) => (
        <div key={p.id} {...option(i, () => onPickProject?.(p))}>
          <Folder size={14} strokeWidth={1.75} aria-hidden className="mt-[3px] text-ink-3" />
          <div className="min-w-0">
            <span className="block truncate text-3 text-ink">{projectLabel(p)}</span>
            <p className="font-mono text-1 text-ink-3">Project</p>
          </div>
        </div>
      ))}
      {hits.map((h, n) => (
        <div key={h.taskId} {...option(projects.length + n, () => onPick(h))}>
          <MessageSquare size={14} strokeWidth={1.75} aria-hidden className="mt-[3px] text-ink-3" />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-3 text-ink">
                {/* A child names its parent first, as its own title is often generic. */}
                {h.parentTitle && <span className="text-ink-3">{h.parentTitle} / </span>}
                {taskTitle({ title: h.taskTitle })}
              </span>
              <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">{ago(h.at)}</span>
            </div>
            <p className="truncate font-mono text-1 text-ink-3">
              {projectOf(h)}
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
