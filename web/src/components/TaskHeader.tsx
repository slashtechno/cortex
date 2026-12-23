// The task page's header: its title under its parent, its state and menu, and what it has open (apps, ports, the browser).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { AppWindow, ChevronLeft, CornerLeftUp, Globe, Plug } from "lucide-react";
import { isBrowserTool, viewState, type TaskSummary, type TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ownershipPath, projectNameOf, taskTitle, useProjects, useTasks } from "../lib/ownership.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import type { usePanel } from "../lib/panel.ts";
import { byPort, loopback } from "../lib/ports.ts";
import { chipClass } from "../lib/control.ts";
import { iconClass } from "./Form.tsx";
import { StatusGlyph } from "./Status.tsx";
import { TaskMenu } from "./TaskMenu.tsx";

/** `folder`: the task's folder, once known. `zen`: tool calls and reasoning hidden from the log. `onLoaded`: opens the notes and skills the task loaded. */
export function TaskHeader({
  taskId,
  task,
  view,
  side,
  folder,
  zen,
  onLoaded,
}: {
  taskId: string;
  task: TaskSummary | undefined;
  view: TaskView | null;
  side: ReturnType<typeof usePanel>;
  folder?: string;
  zen: { on: boolean; onChange: (on: boolean) => void };
  onLoaded: () => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const tasks = useTasks();
  const projects = useProjects();
  const path = ownershipPath(projects.data ?? [], tasks.data ?? [], { taskId });
  const state = view && view.status !== "idle" ? viewState(view.status) : null;
  const project = task ? projectNameOf(projects.data, task.projectId) : null;
  const parent = task?.parentId ? (tasks.data?.find((t) => t.id === task.parentId) ?? { id: task.parentId, title: "" }) : null;
  // Ports change without a task event, so they are read again while the task is open.
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  // The task's running apps open by name; a port one of them serves is not listed again.
  const mine = apps.data?.filter((a) => a.taskId === taskId && a.state !== "stopped") ?? [];
  const ports = byPort(activity.data?.listeners.filter((l) => l.taskId === taskId && !mine.some((a) => a.port === l.port)) ?? []);
  const openBrowser = () => side.open({ kind: "browser" });
  const browserOpen = side.panel?.kind === "browser";
  const browsed = browserOpen || view?.items.some((i) => i.kind === "tool" && isBrowserTool(i.tool));
  const handingOver = view?.items.some((i) => i.kind === "tool" && isHandover(i) && i.state === "waiting");

  async function rename(title: string) {
    await api.renameTask(taskId, title);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  return (
    // Sized by the conversation's width, which the side panel narrows, not the screen's.
    <header className="sticky top-0 z-10 flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule bg-paper px-[var(--gutter)] py-2 @lg:flex-nowrap @lg:py-0">
      <Link to="/tasks" aria-label="Tasks" title="Tasks" className={cn(iconClass("lg"), "-ml-2 text-ink-2 md:hidden")}>
        <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
      </Link>
      <p className="flex min-w-0 flex-1 items-center text-3" title={path}>
        {parent && (
          // A child's parent, as a crumb before its own title; a phone keeps only the arrow.
          <Link
            to={`/t/${parent.id}`}
            title={`Parent task: ${taskTitle(parent)}`}
            className="press -ml-1 inline-flex min-w-0 shrink items-center gap-1 rounded-1 px-1 py-0.5 text-ink-2 @max-xl:mr-1 @max-xl:shrink-0"
          >
            <CornerLeftUp size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
            <span className="max-w-48 truncate @max-xl:sr-only">{taskTitle(parent)}</span>
            <span aria-hidden className="text-ink-3 @max-xl:hidden">
              /
            </span>
          </Link>
        )}
        <span className="min-w-0 truncate font-medium text-ink">{taskTitle(task)}</span>
        {project && !parent && <span className="shrink-0 text-ink-3 @max-3xl:hidden">&nbsp;· {project}</span>}
      </p>
      {state && <StatusGlyph state={state} className="shrink-0" />}
      <div className="flex items-center gap-1 @lg:order-last">
        {browsed && (
          <button
            type="button"
            onClick={() => (browserOpen ? side.close() : openBrowser())}
            aria-label="Browser"
            aria-pressed={browserOpen}
            title={handingOver ? "The browser waits for you" : "Browser"}
            className={cn(iconClass("lg"), "relative aria-pressed:bg-ink-wash aria-pressed:text-ink")}
          >
            <Globe size={18} strokeWidth={1.75} aria-hidden />
            {handingOver && <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-signal" />}
          </button>
        )}
        <TaskMenu
          taskId={taskId}
          path={path}
          live={!!view?.run}
          moveFrom={task && !task.parentId && (projects.data?.length ?? 0) > 1 ? task.projectId : undefined}
          // Replaces the entry, so Back does not return to the deleted task.
          onDeleted={() => navigate("/", { replace: true })}
          rename={task && { title: task.title, onRename: rename }}
          onFiles={folder ? () => side.open({ kind: "folder", path: folder }) : undefined}
          onBrowser={openBrowser}
          zen={zen}
          onLoaded={onLoaded}
        />
      </div>
      {/* The apps and ports the task has open: below the title on a phone, beside it on a wide screen. */}
      {(mine.length > 0 || ports.length > 0) && (
        <div className="-mx-[var(--gutter)] flex basis-full items-center gap-1.5 overflow-x-auto px-[var(--gutter)] @lg:mx-0 @lg:max-w-1/2 @lg:basis-auto @lg:px-0">
          {mine.map((a) => (
            <a key={a.id} href={a.url ?? undefined} target="_blank" rel="noreferrer" aria-disabled={!a.url} className={chipClass} title={a.url ? `Open ${a.name}` : "No address from here"}>
              <AppWindow size={14} strokeWidth={1.75} aria-hidden /> {a.name}
            </a>
          ))}
          {ports.map((l) => (
            <a
              key={l.port}
              href={l.url && !loopback(l) ? l.url : undefined}
              target="_blank"
              rel="noreferrer"
              aria-disabled={!l.url || loopback(l)}
              className={chipClass}
              title={l.url && !loopback(l) ? `Open port ${l.port}` : `Port ${l.port} listens on ${l.address} only; listen on 0.0.0.0 to open it`}
            >
              <Plug size={14} strokeWidth={1.75} aria-hidden /> Port {l.port}
            </a>
          ))}
        </div>
      )}
    </header>
  );
}
