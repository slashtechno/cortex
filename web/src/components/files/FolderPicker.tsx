// A folders-only tree for choosing where something goes; a project only opens, since files live in its folders.
import { useState } from "react";
import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { holder } from "../../lib/files.ts";
import { toggled, useFileRows } from "./useFileRows.ts";

/** `exclude`: a folder that cannot be chosen, with everything inside it (the folder being moved). */
export function FolderPicker({ value, onChange, exclude }: { value: string | null; onChange: (path: string) => void; exclude?: string }) {
  const [expanded, setExpanded] = useState(() => new Set(["projects/home"]));
  const { rows, errors } = useFileRows(expanded);
  const folders = rows.filter((r) => r.type === "dir" && !(exclude && (r.path === exclude || r.path.startsWith(`${exclude}/`))));
  return (
    <div role="tree" aria-label="Folders" className="max-h-72 overflow-y-auto rounded-1 border border-rule p-1">
      {errors.map((e) => (
        <p key={e} role="alert" className="px-2 py-1 text-2 text-fail">
          {e}
        </p>
      ))}
      {folders.map((r) => {
        const open = expanded.has(r.path);
        const target = r.kind === "project" ? null : holder(r.path);
        const chosen = !!target && target === value;
        return (
          <div key={r.path} role="treeitem" tabIndex={-1} aria-level={r.depth + 1} aria-expanded={open} aria-selected={chosen} className={cn("flex items-center rounded-1", chosen && "bg-ink-wash")}>
            <button
              type="button"
              aria-label={open ? `Close ${r.label}` : `Open ${r.label}`}
              onClick={() => setExpanded((e) => toggled(e, r.path))}
              className="press inline-flex size-[var(--row)] shrink-0 items-center justify-center rounded-1 text-ink-3"
              style={{ marginLeft: r.depth * 16 }}
            >
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
            </button>
            <button
              type="button"
              onClick={() => (target ? onChange(target) : setExpanded((e) => toggled(e, r.path)))}
              className="press flex h-[var(--row)] min-w-0 flex-1 items-center gap-1.5 rounded-1 pr-2 text-left text-3"
            >
              {open ? <FolderOpen size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" /> : <Folder size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />}
              <span className={cn("min-w-0 truncate", r.kind === "project" ? "font-mono text-2 text-ink" : "text-ink-2")}>{r.label}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
