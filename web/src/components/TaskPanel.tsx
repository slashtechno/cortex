// The task page's side panel: a file's preview, the file tree open at the task's folder, or the live browser. Beside the conversation from xl, over it below.
import { useMemo } from "react";
import { Link, useLocation } from "react-router";
import { ExternalLink, X } from "lucide-react";
import { ancestors } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import type { TaskItem, ToolItem } from "@cortex/shared";
import { toolSubject } from "../lib/format.ts";
import { hm, useZone } from "../lib/time.ts";
import type { Panel } from "../lib/panel.ts";
import { BrowserPanel } from "./BrowserPanel.tsx";
import { FilePreview } from "./files/FilePreview.tsx";
import { FileTree } from "./files/FileTree.tsx";
import { IconButton } from "./Form.tsx";

/** The step in this task that last wrote the file, as a link to it in the log. */
function WrittenBy({ item }: { item: ToolItem }) {
  const { search } = useLocation();
  const zone = useZone();
  const at = item.finishedAt ?? item.startedAt;
  return (
    <p>
      Written by this task:{" "}
      <Link to={{ search, hash: String(item.seq) }} className="font-mono text-1 text-ink-2 underline underline-offset-2">
        {item.tool} {toolSubject(item)}
      </Link>
      {at ? ` · ${hm(at, zone)}` : ""}
    </p>
  );
}

type Props = { taskId: string; items: TaskItem[]; panel: Panel; onOpen: (p: Panel) => void; onUp: (path: string) => void; onClose: () => void };

export function TaskPanel({ taskId, items, panel, onOpen, onUp, onClose }: Props) {
  const projects = useProjects();
  const tasks = useTasks();
  const path = panel.kind === "browser" ? "" : panel.path;
  const initial = useMemo(() => [...ancestors(path), path], [path]);
  const writer = panel.kind === "file" ? items.findLast((i): i is ToolItem => i.kind === "tool" && !!i.filesChanged?.includes(panel.path)) : undefined;
  return (
    <aside
      aria-label={panel.kind === "file" ? "File" : panel.kind === "browser" ? "Browser" : "Files"}
      className="absolute inset-0 z-20 flex min-h-0 flex-col bg-paper pb-[env(safe-area-inset-bottom)] xl:static xl:pb-0 xl:z-auto xl:w-[min(40rem,45%)] xl:shrink-0 xl:border-l xl:border-rule"
    >
      {panel.kind === "browser" ? (
        <BrowserPanel taskId={taskId} items={items} onClose={onClose} />
      ) : panel.kind === "file" ? (
        <FilePreview
          key={`${panel.path}:${panel.line ?? ""}`}
          path={panel.path}
          {...(panel.line ? { line: panel.line } : {})}
          projects={projects.data ?? []}
          tasks={tasks.data ?? []}
          closeAlways
          onClose={onClose}
          onBack={() => onUp(panel.path)}
          onMoved={(to) => (to ? onOpen({ kind: "file", path: to }) : onClose())}
          {...(writer ? { origin: <WrittenBy item={writer} /> } : {})}
        />
      ) : (
        <>
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)]">
            <p className="min-w-0 flex-1 truncate text-3 font-medium">Files</p>
            <Link to={`/files?open=${encodeURIComponent(panel.path)}`} className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open in Files
            </Link>
            <IconButton icon={X} label="Close" size="lg" onClick={onClose} className="-mr-2" />
          </div>
          <FileTree selected={null} onSelect={(path) => onOpen({ kind: "file", path })} initial={initial} />
        </>
      )}
    </aside>
  );
}
