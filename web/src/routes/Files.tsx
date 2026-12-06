// Files: one tree per project and task, a preview beside it (in place of it on narrow screens), and Trash.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "../lib/cn.ts";
import { ChevronLeft, ChevronRight, Download, File, FileImage, FileText, Folder, FolderOpen, Trash2 } from "lucide-react";
import type { FilePreview, ProjectSummary, TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { ancestors, filePath, flatten, isImage, isMarkdown, type Row } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Confirm } from "../components/Confirm.tsx";
import { MenuButton, MenuItem, menuDanger, menuItem } from "../components/Menu.tsx";
import { PageHeader, Tabs, Empty } from "../components/Page.tsx";
import { Trash } from "./Trash.tsx";

const ROW = 36;

function RowIcon({ row, open }: { row: Row; open: boolean }) {
  const p = { size: 16, strokeWidth: 1.75, "aria-hidden": true, className: "shrink-0 text-ink-3" } as const;
  if (row.type === "dir") return open ? <FolderOpen {...p} /> : <Folder {...p} />;
  if (isImage(row.name)) return <FileImage {...p} />;
  return /\.(md|txt|json|ts|js|py|csv|html|css|ya?ml|toml|sh|log)$/i.test(row.name) ? <FileText {...p} /> : <File {...p} />;
}

/** Trash a file or a plain folder; project, task and shared folders go with their owner. */
function TrashButton({
  path,
  label,
  projects,
  tasks,
  onDone,
  compact = false,
}: {
  path: string;
  label: string;
  projects: ProjectSummary[];
  tasks: TaskSummary[];
  onDone?: () => void;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <MenuButton label={`${label} menu`} size="sm">
          <MenuItem className={menuItem} render={<a href={api.rawUrl(path, true)} download />}>
            <Download size={16} strokeWidth={1.75} aria-hidden /> Download
          </MenuItem>
          <MenuItem className={menuDanger} onClick={() => setOpen(true)}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Move to Trash
          </MenuItem>
        </MenuButton>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-fail">
          <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Move to Trash
        </button>
      )}
      <Confirm
        open={open}
        onOpenChange={setOpen}
        title="Move to Trash"
        path={filePath(path, projects, tasks)}
        detail="You can restore it from Trash."
        action="Move to Trash"
        onConfirm={async () => {
          await api.trashFile(path);
          await qc.invalidateQueries({ queryKey: ["files"] });
          await qc.invalidateQueries({ queryKey: ["trash"] });
          onDone?.();
        }}
      />
    </>
  );
}

/** What a file shows: an image, rendered markdown, text, or a note when there is no preview. */
export function PreviewBody({ name, src, data, error }: { name: string; src: string; data?: FilePreview; error?: Error | null }) {
  if (isImage(name)) return <img src={src} alt={name} className="max-w-full rounded-1 border border-rule" />;
  if (error)
    return (
      <p role="alert" className="text-2 text-fail">
        {error.message}
      </p>
    );
  if (!data) return <p className="text-2 text-ink-3">Loading</p>;
  if (data.binary) return <Empty title="No preview for this file" detail="Download it to open it." />;
  return (
    <>
      {isMarkdown(name) ? (
        <div className="max-w-[var(--measure)] text-3">
          <Markdown text={data.text} />
        </div>
      ) : (
        <pre className="font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2">{data.text}</pre>
      )}
      {data.truncated && <p className="mt-3 font-mono text-1 text-ink-3">Showing the first {bytes(data.text.length)}. Download the file for all of it.</p>}
    </>
  );
}

function Preview({ path, projects, tasks, onClose }: { path: string; projects: ProjectSummary[]; tasks: TaskSummary[]; onClose: () => void }) {
  const name = path.split("/").at(-1) ?? path;
  const preview = useQuery({ queryKey: ["preview", path], queryFn: () => api.preview(path), enabled: !isImage(name), retry: false });
  return (
    <section aria-label={`Preview of ${name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-14 flex-wrap items-center gap-2 border-b border-rule px-[var(--gutter)] py-2">
        <button type="button" onClick={onClose} aria-label="Back to files" className="press -ml-2 inline-flex size-9 items-center justify-center rounded-1 text-ink-2 lg:hidden">
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
        </button>
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-3 font-medium">{name}</p>
          <p className="truncate font-mono text-1 text-ink-3" title={filePath(path, projects, tasks)}>
            {filePath(path, projects, tasks)}
          </p>
        </div>
        {preview.data && <span className="font-mono text-1 text-ink-3 tabular-nums">{bytes(preview.data.size)}</span>}
        <a href={api.rawUrl(path, true)} download className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
          <Download size={14} strokeWidth={1.75} aria-hidden /> Download
        </a>
        <TrashButton path={path} label={name} projects={projects} tasks={tasks} onDone={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-[var(--gutter)] py-4">
        <PreviewBody name={name} src={api.rawUrl(path)} data={preview.data} error={preview.error} />
      </div>
    </section>
  );
}

/** One row of the tree, absolutely placed by the virtual list. */
export function TreeRow({
  row,
  open,
  selected,
  empty,
  style,
  onActivate,
  projects,
  tasks,
}: {
  row: Row;
  open: boolean;
  selected: boolean;
  empty: boolean;
  style: CSSProperties;
  onActivate: () => void;
  projects: ProjectSummary[];
  tasks: TaskSummary[];
}) {
  return (
    <div
      role="treeitem"
      tabIndex={-1}
      aria-level={row.depth + 1}
      aria-expanded={row.type === "dir" ? open : undefined}
      aria-selected={selected}
      className={cn("group absolute inset-x-0 flex items-center gap-1 rounded-1 pr-1", selected && "bg-ink-wash")}
      style={style}
    >
      <button type="button" onClick={onActivate} className="press flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-1 text-left text-3" style={{ paddingLeft: 8 + row.depth * 16 }}>
        {row.type === "dir" ? (
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        ) : (
          <span className="w-3.5 shrink-0" />
        )}
        <RowIcon row={row} open={open} />
        <span className={cn("min-w-0 truncate", row.kind === "project" ? "font-mono text-2 text-ink" : "text-ink-2")}>{row.label}</span>
        {row.kind === "task" && <span className="truncate font-mono text-1 text-ink-3 max-sm:hidden">{row.name}</span>}
        {empty && <span className="font-mono text-1 text-ink-3">empty</span>}
      </button>
      {row.size !== null && <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums">{bytes(row.size)}</span>}
      {row.kind === "entry" && (
        <span className="shrink-0 opacity-100 [@media(pointer:fine)]:opacity-0 [@media(pointer:fine)]:group-hover:opacity-100 [@media(pointer:fine)]:group-focus-within:opacity-100">
          <TrashButton compact path={row.path} label={row.name} projects={projects} tasks={tasks} />
        </span>
      )}
      {row.kind === "task" && row.taskId && (
        <Link to={`/t/${row.taskId}`} className="press shrink-0 rounded-1 px-2 py-1 font-mono text-1 text-ink-3">
          task
        </Link>
      )}
    </div>
  );
}

function Tree({ selected, onSelect, initial }: { selected: string | null; onSelect: (path: string) => void; initial: string[] }) {
  const projects = useProjects();
  const tasks = useTasks();
  const [expanded, setExpanded] = useState(() => new Set(["projects/home", ...initial]));
  useEffect(() => setExpanded((e) => (initial.every((p) => e.has(p)) ? e : new Set([...e, ...initial]))), [initial]);
  const open = [...expanded];
  const lists = useQueries({ queries: open.map((path) => ({ queryKey: ["files", path], queryFn: () => api.files(path), retry: false })) });
  const byPath = new Map(open.map((p, i) => [p, lists[i]!]));
  const rows = useMemo(
    () => flatten(projects.data ?? [], tasks.data ?? [], expanded, (p) => byPath.get(p)?.data?.entries),
    // Listings are read through byPath; the joined update times change when any of them loads.
    [projects.data, tasks.data, expanded, lists.map((l) => l.dataUpdatedAt).join()],
  );
  const scroll = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => ROW, overscan: 12 });
  const toggle = (path: string) => setExpanded((e) => (e.has(path) ? new Set([...e].filter((x) => x !== path && !x.startsWith(`${path}/`))) : new Set([...e, path])));
  const errors = lists.flatMap((l, i) => (l.error && l.error instanceof Error && !/not.found|no such/i.test(l.error.message) ? [`${open[i]}: ${l.error.message}`] : []));

  return (
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto px-2 py-2" role="tree" aria-label="Files">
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
              empty={row.type === "dir" && isOpen && byPath.get(row.path)?.data?.entries.length === 0}
              style={{ top: vi.start, height: ROW }}
              onActivate={() => (row.type === "dir" ? toggle(row.path) : onSelect(row.path))}
              projects={projects.data ?? []}
              tasks={tasks.data ?? []}
            />
          );
        })}
      </div>
    </div>
  );
}

export function Files() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "trash" ? "trash" : "files";
  const selected = params.get("file");
  const projects = useProjects();
  const tasks = useTasks();
  // `open` names a folder to show expanded, such as a task's.
  const open = params.get("open");
  const initial = useMemo(() => [...(selected ? ancestors(selected) : []), ...(open ? [...ancestors(open), open] : [])], [selected, open]);
  const select = (file: string | null) => setParams(file ? { file } : {});

  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Files">
        <Tabs
          value={view}
          onChange={(v) => setParams(v === "trash" ? { view: "trash" } : {})}
          options={[
            { value: "files", label: "Files" },
            { value: "trash", label: "Trash" },
          ]}
        />
      </PageHeader>
      {view === "trash" ? (
        <Trash />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className={cn("flex min-h-0 w-full flex-col lg:w-[26rem] lg:shrink-0 lg:border-r lg:border-rule", selected && "max-lg:hidden")}>
            <Tree selected={selected} onSelect={select} initial={initial} />
          </div>
          {selected ? (
            <Preview key={selected} path={selected} projects={projects.data ?? []} tasks={tasks.data ?? []} onClose={() => select(null)} />
          ) : (
            <div className="hidden flex-1 lg:flex">
              <Empty title="Choose a file" detail="Its contents show here." />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
