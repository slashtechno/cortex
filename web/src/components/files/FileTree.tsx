// The file tree: one row per project, task folder and file, virtualized. Folders take dropped files (an upload) and dragged rows (a move).
import { iconClass } from "../Form.tsx";
import { readStored, writeStored, type StoredKey } from "../../lib/stored.ts";
import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Link } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowUpRight, Download, Folder, FolderOpen } from "lucide-react";
import { Chevron } from "../Fold.tsx";
import { fileIcon } from "../../lib/fileKind.ts";
import { projectFolder, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { cn, HOVER_REVEAL } from "../../lib/cn.ts";
import { api } from "../../lib/api.ts";
import { bytes } from "../../lib/format.ts";
import { holder, movable, type Row } from "../../lib/files.ts";
import { FileMenu } from "./FileActions.tsx";
import { toggled, useFileRows } from "./useFileRows.ts";
import { MiddleTruncate } from "../MiddleTruncate.tsx";

const ROW = 36;
/** What a dragged row carries: its path. */
const DRAG = "application/x-cortex-path";

function RowIcon({ row, open }: { row: Row; open: boolean }) {
  const Icon = row.type === "dir" ? (open ? FolderOpen : Folder) : fileIcon(row.name);
  return <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />;
}

export type Drops = { files: (folder: string, files: File[]) => void; path: (from: string, folder: string) => void };

/** One row of the tree, absolutely placed by the virtual list. */
function TreeRow({
  row,
  open,
  selected,
  target = false,
  note,
  style,
  onActivate,
  projects,
  tasks,
  drops,
  onMoved,
  index,
  tabbable,
  onFocusRow,
}: {
  /** Its place in the list, which the arrow keys move through. */
  index: number;
  /** The one row Tab reaches, as a tree is one stop. */
  tabbable: boolean;
  onFocusRow: () => void;
  row: Row;
  open: boolean;
  selected: boolean;
  /** The folder uploads and new folders go to. */
  target?: boolean;
  /** What an open folder with no rows says: Empty or Loading. */
  note?: string;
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
      data-row={index}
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
      <button
        type="button"
        tabIndex={tabbable ? 0 : -1}
        onFocus={onFocusRow}
        onClick={onActivate}
        className="press flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-1 text-left text-3"
        style={{ paddingLeft: 8 + row.depth * 16 }}
      >
        {row.type === "dir" ? <Chevron open={open} className="text-ink-3" /> : <span className="w-3.5 shrink-0" />}
        <RowIcon row={row} open={open} />
        {row.kind === "entry" || row.kind === "shared" ? (
          <MiddleTruncate text={row.label} className="text-ink-2" />
        ) : (
          <span className={cn("min-w-0 truncate", row.kind === "root" ? "font-medium text-ink" : "text-ink-2")}>{row.label}</span>
        )}
        {target ? <span className="shrink-0 text-1 text-ink-3">Uploads go here</span> : note && <span className="shrink-0 text-1 text-ink-3">{note}</span>}
      </button>
      {row.size !== null && <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">{bytes(row.size)}</span>}
      <span className={cn("shrink-0", HOVER_REVEAL, "group-focus-within:opacity-100 has-[[data-popup-open]]:opacity-100")}>
        {movable(row) ? (
          <FileMenu path={row.path} isDir={row.type === "dir"} projects={projects} tasks={tasks} onMoved={onMoved} />
        ) : (
          <a href={api.zipUrl(row.path)} download aria-label={`Download ${row.label}`} title="Download" className={cn(iconClass("sm"), "text-ink-3")}>
            <Download size={16} strokeWidth={1.75} aria-hidden />
          </a>
        )}
      </span>
      {row.kind === "task" && row.taskId && (
        <Link to={`/t/${row.taskId}`} aria-label={`Open task ${row.label}`} title="Open task" className={cn(iconClass("sm"), "text-ink-3")}>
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
  const [expanded, setExpanded] = useState(() => new Set([projectFolder("home"), ...(remember ? readStored(remember) : []), ...initial]));
  useEffect(() => {
    if (remember) writeStored(remember, [...expanded]);
  }, [remember, expanded]);
  useEffect(() => setExpanded((e) => (initial.every((p) => e.has(p)) ? e : new Set([...e, ...initial]))), [initial]);
  const { rows, errors, noteFor, projects, tasks } = useFileRows(expanded);
  const scroll = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => ROW, overscan: 12 });

  // The tree's keys, as WAI-ARIA describes them: up and down, right opens or enters, left closes or goes to the parent, Home, End and a letter.
  const [focus, setFocus] = useState(0);
  const current = Math.min(focus, Math.max(rows.length - 1, 0));
  const focusRow = (i: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setFocus(n);
    v.scrollToIndex(n);
    requestAnimationFrame(() => scroll.current?.querySelector<HTMLElement>(`[data-row="${n}"] button`)?.focus());
  };
  function onKey(e: React.KeyboardEvent) {
    const row = rows[current];
    // A row's menu and dialogs render in portals, whose keys still bubble here: only a row's own keys move the tree.
    if (!(e.target as HTMLElement).closest("[data-row]")) return;
    if (!row || e.altKey || e.ctrlKey || e.metaKey) return;
    const isOpen = expanded.has(row.path);
    const keys: Record<string, () => void> = {
      ArrowDown: () => focusRow(current + 1),
      ArrowUp: () => focusRow(current - 1),
      Home: () => focusRow(0),
      End: () => focusRow(rows.length - 1),
      ArrowRight: () => (row.type !== "dir" ? undefined : isOpen ? focusRow(current + 1) : activate(row)),
      ArrowLeft: () => {
        if (row.type === "dir" && isOpen) return activate(row);
        const parent = rows.slice(0, current).findLastIndex((r) => r.depth < row.depth);
        if (parent >= 0) focusRow(parent);
      },
    };
    const act = keys[e.key];
    if (act) {
      e.preventDefault();
      act();
      return;
    }
    // A letter jumps to the next row whose name starts with it.
    if (e.key.length === 1 && e.key.trim()) {
      const k = e.key.toLowerCase();
      const order = [...rows.slice(current + 1), ...rows.slice(0, current + 1)];
      const hit = order.find((r) => r.label.toLowerCase().startsWith(k));
      if (hit) focusRow(rows.indexOf(hit));
    }
  }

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
      onKeyDown={onKey}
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
              note={row.type === "dir" && isOpen ? noteFor(row.path) : undefined}
              style={{ top: vi.start, height: ROW }}
              onActivate={() => activate(row)}
              index={vi.index}
              tabbable={vi.index === current}
              onFocusRow={() => setFocus(vi.index)}
              projects={projects}
              tasks={tasks}
              drops={drops}
              onMoved={onMoved && ((to) => onMoved(row.path, to))}
            />
          );
        })}
      </div>
    </div>
  );
}
