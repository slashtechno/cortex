// The task page's side panel: a file's preview, the file tree open at the task's folder, the live browser, what the task keeps running, or its schedules. Beside the conversation from xl, over it below.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { ExternalLink, X } from "lucide-react";
import { ancestors } from "../lib/files.ts";
import { useConnections, useProjects, useTasks } from "../lib/ownership.ts";
import type { TaskItem, ToolItem } from "@cortex/shared";
import { callLink } from "../lib/threadScroll.ts";
import { toolView } from "../lib/toolView.ts";
import { hm, useZone } from "../lib/time.ts";
import type { Panel, usePanel } from "../lib/panel.ts";
import { BrowserPanel } from "./BrowserPanel.tsx";
import { RunningPanel } from "./RunningPanel.tsx";
import { SchedulesPanel } from "./SchedulesPanel.tsx";
import { FilePreview } from "./files/FilePreview.tsx";
import { FileTree } from "./files/FileTree.tsx";
import { buttonClass, IconButton } from "./Form.tsx";

/** The step in this task that last wrote the file, as a link to it in the log. */
function WrittenBy({ taskId, item, covering }: { taskId: string; item: ToolItem; covering: boolean }) {
  const { search } = useLocation();
  const zone = useZone();
  const at = item.finishedAt ?? item.startedAt;
  const { verb, subject } = toolView(item, { connections: useConnections().data });
  return (
    <p className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0">Written by</span>
      <Link to={callLink(taskId, item.callId, covering ? "" : search)} title="Show in the log" className="min-w-0 truncate text-ink-2 underline underline-offset-2">
        {verb}
        <span className="ml-1.5 font-mono text-1">{subject}</span>
      </Link>
      {at && <span className="shrink-0 font-mono text-1 tabular-nums">{hm(at, zone)}</span>}
    </p>
  );
}

const NAME = { file: "File", folder: "Files", browser: "Browser", running: "Running", scheduled: "Scheduled" } satisfies Record<Panel["kind"], string>;

/** `covering`: it lies over the conversation, so it takes the focus and Escape closes it. */
type Props = { covering: boolean; taskId: string; items: TaskItem[]; panel: Panel; side: Omit<ReturnType<typeof usePanel>, "panel"> };

export function TaskPanel({ covering, taskId, items, panel, side }: Props) {
  const projects = useProjects();
  const tasks = useTasks();
  const path = "path" in panel ? panel.path : "";
  const initial = useMemo(() => [...ancestors(path, projects.data ?? [], tasks.data ?? []), path], [path, projects.data, tasks.data]);
  const writer = panel.kind === "file" ? items.findLast((i): i is ToolItem => i.kind === "tool" && !!i.filesChanged?.includes(panel.path)) : undefined;
  const aside = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    if (covering && !aside.current!.contains(document.activeElement)) aside.current!.focus();
  }, [covering, panel.kind, path]);
  // Closed with the focus inside, it goes back to what opened the panel.
  useEffect(
    () => () => {
      if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    },
    [opener],
  );
  return (
    <aside
      ref={aside}
      tabIndex={-1}
      onKeyDown={(e) => {
        // The browser's page takes Escape itself; a dialog opened from here is outside the aside.
        if (covering && e.key === "Escape" && !e.defaultPrevented && panel.kind !== "browser" && e.currentTarget.contains(e.target as Node)) side.close();
      }}
      aria-label={NAME[panel.kind]}
      className="absolute inset-0 z-20 flex min-h-0 flex-col overflow-clip bg-paper outline-none pb-[var(--safe-bottom)] xl:static xl:pb-0 xl:z-auto xl:w-[min(40rem,45%)] xl:shrink-0 xl:border-l xl:border-rule"
    >
      {panel.kind === "browser" ? (
        <BrowserPanel key={tasks.data?.find((t) => t.id === taskId)?.browser} taskId={taskId} items={items} onClose={side.close} />
      ) : panel.kind === "file" ? (
        <FilePreview
          key={`${panel.path}#${panel.at ?? ""}`}
          path={panel.path}
          at={panel.at}
          projects={projects.data ?? []}
          tasks={tasks.data ?? []}
          onClose={side.close}
          onBack={() => side.up(panel.path)}
          onFolder={() => side.replace({ kind: "folder", path: panel.path })}
          onMoved={(to) => (to ? side.replace({ kind: "file", path: to }) : side.close())}
          origin={writer && <WrittenBy taskId={taskId} item={writer} covering={covering} />}
        />
      ) : (
        <>
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)]">
            <p className="min-w-0 flex-1 truncate text-3 font-medium">{NAME[panel.kind]}</p>
            {panel.kind === "folder" && (
              <Link to={`/files?open=${encodeURIComponent(panel.path)}`} className={buttonClass("quiet", "sm")}>
                <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open in Files
              </Link>
            )}
            <IconButton icon={X} label="Close" size="lg" onClick={side.close} className="-mr-2" />
          </div>
          {panel.kind === "running" ? (
            <RunningPanel taskId={taskId} covering={covering} />
          ) : panel.kind === "scheduled" ? (
            <SchedulesPanel taskId={taskId} />
          ) : (
            <FileTree selected={null} onSelect={(path) => side.open({ kind: "file", path })} initial={initial} />
          )}
        </>
      )}
    </aside>
  );
}
