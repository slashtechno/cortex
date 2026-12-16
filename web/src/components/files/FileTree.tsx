// The file tree: one row per project, task folder and file, virtualized. Folders take dropped files (an upload) and dragged rows (a move).
import { readStored, writeStored, type StoredKey } from "../../lib/stored.ts";
import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Link } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowUpRight, ChevronRight, File, FileImage, FileText, Folder, FolderOpen } from "lucide-react";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { cn } from "../../lib/cn.ts";
import { bytes } from "../../lib/format.ts";
import { holder, isImage, movable, type Row } from "../../lib/files.ts";
import { FileMenu } from "./FileActions.tsx";
import { toggled, useFileRows } from "./useFileRows.ts";
import { MiddleTruncate } from "../MiddleTruncate.tsx";

const ROW = 36;
/** What a dragged row carries: its path. */
const DRAG = "application/x-cortex-path";

function RowIcon({ row, open }: { row: Row; open: boolean }) {
  const p = { size: 16, strokeWidth: 1.75, "aria-hidden": true, className: "shrink-0 text-ink-3" } as const;
  if (row.type === "dir") return open ? <FolderOpen {...p} /> : <Folder {...p} />;
  if (isImage(row.name)) return <FileImage {...p} />;
  return /\.(md|txt|json|ts|js|py|csv|html|css|ya?ml|toml|sh|log)$/i.test(row.name) ? <FileText {...p} /> : <File {...p} />;
}

export type Drops = { files: (folder: string, files: File[]) => void; path: (from: string, folder: string) => void };

/** One row of the tree, absolutely placed by the virtual list. */
function TreeRow({
  row,
  open,
  selected,
  target = false,
  empty,
  style,
  onActivate,
  projects,
  tasks,
  drops,
  onMoved,
}: {
  row: Row;
  open: boolean;
  selected: boolean;
  /** The folder uploads and new folders go to. */
  target?: boolean;
  empty: boolean;
  style: CSSProperties;
  onActivate: () => void;
  projects: ProjectSummary[];
  tasks: TaskSummary[];
  drops?: Drops;
  onMoved?: (to: string | null) => void;
}) {
  const [over, setOver] = useState(false);
  const into = row.type === "dir" ? holder(row.path) : null;
  const accepts = (e: DragEvent) => !!drops && !!into && (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes(DRAG));
  return (
    <div
      role="treeitem"
      tabIndex={-1}
      aria-level={row.depth + 1}
      aria-expanded={row.type === "dir" ? open : undefined}
      aria-selected={selected}
      draggable={!!drops && movable(row)}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, row.path);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!accepts(e) || !into) return;
        e.preventDefault();
        e.stopPropagation();
        const from = e.dataTransfer.getData(DRAG);
        if (from) drops!.path(from, into);
        else drops!.files(into, [...e.dataTransfer.files]);
      }}
      className={cn("group absolute inset-x-0 flex items-center gap-1 rounded-1 pr-1", selected && "bg-ink-wash", over && "bg-ink-wash outline-1 outline-dashed -outline-offset-1 outline-rule-strong")}
      style={style}
    >
      <button type="button" onClick={onActivate} className="press flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-1 text-left text-3" style={{ paddingLeft: 8 + row.depth * 16 }}>
        {row.type === "dir" ? (
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        ) : (
          <span className="w-3.5 shrink-0" />
        )}
        <RowIcon row={row} open={open} />
        {row.kind === "entry" || row.kind === "shared" ? (
          <MiddleTruncate text={row.label} className="text-ink-2" />
        ) : (
          <span className={cn("min-w-0 truncate", row.kind === "project" ? "font-medium text-ink" : "text-ink-2")}>{row.label}</span>
        )}
        {target ? <span className="shrink-0 text-1 text-ink-3">Uploads go here</span> : empty && <span className="text-1 text-ink-3">Empty</span>}
      </button>
      {row.size !== null && <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">{bytes(row.size)}</span>}
      {movable(row) && (
        <span className="shrink-0 opacity-100 [@media(pointer:fine)]:opacity-0 [@media(pointer:fine)]:group-hover:opacity-100 [@media(pointer:fine)]:group-focus-within:opacity-100 [@media(pointer:fine)]:has-[[data-popup-open]]:opacity-100">
          <FileMenu path={row.path} isDir={row.type === "dir"} projects={projects} tasks={tasks} {...(onMoved ? { onMoved } : {})} />
        </span>
      )}
      {row.kind === "task" && row.taskId && (
        <Link to={`/t/${row.taskId}`} aria-label={`Open task ${row.label}`} title="Open task" className="press inline-flex size-7 shrink-0 items-center justify-center rounded-1 text-ink-3">
          <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      )}
    </div>
  );
}

export function FileTree({
  selected,
  onSelect,
  initial,
  folder,
  onFolder,
  drops,
  onMoved,
  remember,
}: {
  selected: string | null;
  onSelect: (path: string) => void;
  /** Folders to show open. */
  initial: string[];
  /** The folder uploads go to; without `drops`, rows neither take drops nor drag. */
  folder?: string;
  onFolder?: (path: string) => void;
  drops?: Drops;
  onMoved?: (from: string, to: string | null) => void;
  /** Keeps the open folders under this key, so a reload or going back shows them open. */
  remember?: StoredKey<string[]>;
}) {
  const [expanded, setExpanded] = useState(() => new Set(["projects/home", ...(remember ? readStored(remember) : []), ...initial]));
  useEffect(() => {
    if (remember) writeStored(remember, [...expanded]);
  }, [remember, expanded]);
  useEffect(() => setExpanded((e) => (initial.every((p) => e.has(p)) ? e : new Set([...e, ...initial]))), [initial]);
  const { rows, errors, isEmpty, projects, tasks } = useFileRows(expanded);
  const scroll = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => ROW, overscan: 12 });

  function activate(row: Row) {
    if (row.type !== "dir") return onSelect(row.path);
    const into = holder(row.path);
    // Opening a folder makes it the place uploads go; closing it changes nothing.
    if (into && !expanded.has(row.path)) onFolder?.(into);
    setExpanded((e) => toggled(e, row.path));
  }

  return (
    <div
      ref={scroll}
      className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
      role="tree"
      aria-label="Files"
      onDragOver={(e) => drops && e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!drops || folder === undefined || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        drops.files(folder, [...e.dataTransfer.files]);
      }}
    >
      {errors.map((e) => (
        <p key={e} role="alert" className="px-3 py-1 text-2 text-fail">
          {e}
        </p>
      ))}
      <div style={{ height: v.getTotalSize() }} className="relative">
        {v.getVirtualItems().map((vi) => {
          const row = rows[vi.index]!;
          const isOpen = expanded.has(row.path);
          return (
            <TreeRow
              key={row.path}
              row={row}
              open={isOpen}
              selected={selected === row.path}
              target={row.path === folder}
              empty={row.type === "dir" && isOpen && isEmpty(row.path)}
              style={{ top: vi.start, height: ROW }}
              onActivate={() => activate(row)}
              projects={projects}
              tasks={tasks}
              {...(drops ? { drops } : {})}
              {...(onMoved ? { onMoved: (to: string | null) => onMoved(row.path, to) } : {})}
            />
          );
        })}
      </div>
    </div>
  );
}
