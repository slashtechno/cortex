// The task page's side panel: a file's preview, the file tree open at the task's folder, or the live browser. Beside the conversation from xl, over it below.
import { useMemo } from "react";
import { Link } from "react-router";
import { ExternalLink, X } from "lucide-react";
import { ancestors } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import type { TaskItem } from "@cortex/shared";
import type { Panel } from "../lib/panel.ts";
import { BrowserPanel } from "./BrowserPanel.tsx";
import { FilePreview } from "./files/FilePreview.tsx";
import { FileTree } from "./files/FileTree.tsx";

const NO_DROPS = { files: () => {}, path: () => {} };

type Props = { taskId: string; items: TaskItem[]; panel: Panel; onOpen: (p: Panel) => void; onClose: () => void };

export function TaskPanel({ taskId, items, panel, onOpen, onClose }: Props) {
  const projects = useProjects();
  const tasks = useTasks();
  const path = panel.kind === "browser" ? "" : panel.path;
  const initial = useMemo(() => [...ancestors(path), path], [path]);
  return (
    <aside
      aria-label={panel.kind === "file" ? "File" : panel.kind === "browser" ? "Browser" : "Files"}
      className="absolute inset-0 z-20 flex min-h-0 flex-col bg-paper xl:static xl:z-auto xl:w-[min(40rem,45%)] xl:shrink-0 xl:border-l xl:border-rule"
    >
      {panel.kind === "browser" ? (
        <BrowserPanel taskId={taskId} items={items} onClose={onClose} />
      ) : panel.kind === "file" ? (
        <FilePreview
          key={panel.path}
          path={panel.path}
          projects={projects.data ?? []}
          tasks={tasks.data ?? []}
          closeAlways
          onClose={onClose}
          onMoved={(to) => (to ? onOpen({ kind: "file", path: to }) : onClose())}
        />
      ) : (
        <>
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)]">
            <button type="button" onClick={onClose} aria-label="Close" className="press -ml-2 inline-flex size-9 shrink-0 items-center justify-center rounded-1 text-ink-2">
              <X size={18} strokeWidth={1.75} aria-hidden />
            </button>
            <p className="min-w-0 flex-1 truncate text-3 font-medium">Files</p>
            <Link to={`/files?open=${encodeURIComponent(panel.path)}`} className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open in Files
            </Link>
          </div>
          <FileTree selected={null} onSelect={(path) => onOpen({ kind: "file", path })} initial={initial} folder="" onFolder={() => {}} drops={NO_DROPS} onMoved={() => {}} />
        </>
      )}
    </aside>
  );
}
