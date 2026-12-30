// The task page's header: its title under its parent, its state and menu, and what it has open or due (apps, commands, the browser, schedules).
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { AppWindow, CalendarClock, ChevronLeft, CornerLeftUp, Globe, SquareTerminal } from "lucide-react";
import { isBrowserTool, runState, scheduleState, viewState, type TaskSummary, type TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ownershipPath, projectNameOf, taskTitle, useProjects, useTasks } from "../lib/ownership.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import type { usePanel } from "../lib/panel.ts";
import { refresh } from "../lib/queries.ts";
import { useRunning } from "../lib/running.ts";
import { useTaskSchedules } from "../lib/schedules.ts";
import { chipClass } from "../lib/control.ts";
import { iconClass } from "./Form.tsx";
import { StatusGlyph } from "./Status.tsx";
import { TaskMenu } from "./TaskMenu.tsx";
import { useToast } from "./Toaster.tsx";

/** `folder`: the task's folder, once known. `zen`: tool calls and reasoning hidden from the log. `onLoaded`: opens the memories and skills the task loaded. */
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
  const toast = useToast();
  const tasks = useTasks();
  const projects = useProjects();
  const path = ownershipPath(projects.data ?? [], tasks.data ?? [], { taskId });
  const state = view && view.status !== "idle" ? viewState(view.status) : null;
  const project = task ? projectNameOf(projects.data, task.projectId) : null;
  const parent = task?.parentId ? (tasks.data?.find((t) => t.id === task.parentId) ?? { id: task.parentId, title: "" }) : null;
  const { apps, commands } = useRunning(taskId);
  // Running apps open by name from here; the panel lists them all, with the commands.
  const open = apps.filter((a) => a.state !== "stopped");
  const runningOpen = side.panel?.kind === "running";
  const openBrowser = () => side.open({ kind: "browser" });
  const browserOpen = side.panel?.kind === "browser";
  const browsed = browserOpen || view?.items.some((i) => i.kind === "tool" && isBrowserTool(i.tool));
  const handingOver = view?.items.some((i) => i.kind === "tool" && isHandover(i) && i.state === "waiting");

  const due = useTaskSchedules(taskId)
    .map(scheduleState)
    .filter((s) => s === "active" || s === "suggested");
  const scheduledOpen = side.panel?.kind === "scheduled";
  const openScheduled = () => side.open({ kind: "scheduled" });

  async function rename(title: string) {
    await api.renameTask(taskId, title);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  const ended = task && runState(task.status);
  const hasResult = ended === "done" || ended === "failed" || view?.items.some((i) => i.kind === "notice" && i.found);
  // Its page leaves first, or it would count as seen again.
  async function markUnread() {
    navigate("/", { flushSync: true });
    try {
      await api.unread(taskId);
    } catch (e) {
      return toast.failed("Could not mark it unread")(e);
    }
    // Home's first load may have been answered before the mark, and a refresh joins a first load instead of starting over.
    await Promise.all(["updates", "needs"].map((key) => qc.cancelQueries({ queryKey: [key] })));
    await refresh("task");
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
        {project && !parent && (
          <Link to={`/tasks?project=${task!.projectId}`} className="press ml-1 max-w-48 shrink-0 truncate rounded-1 px-1 text-ink-3 @max-3xl:hidden">
            · {project}
          </Link>
        )}
      </p>
      {state && <StatusGlyph state={state} className="shrink-0" />}
      <div className="flex items-center gap-1 @lg:order-last">
        {(apps.length + commands.length > 0 || runningOpen) && (
          <button
            type="button"
            onClick={() => (runningOpen ? side.close() : side.open({ kind: "running" }))}
            aria-label={`Apps and background commands, ${open.length + commands.length} running`}
            aria-pressed={runningOpen}
            title="Apps and background commands"
            className={cn(iconClass("lg"), "w-auto min-w-9 gap-1 px-2 aria-pressed:bg-ink-wash aria-pressed:text-ink")}
          >
            <SquareTerminal size={18} strokeWidth={1.75} aria-hidden />
            {commands.length > 0 && <span className="font-mono text-1 tabular-nums">{commands.length}</span>}
          </button>
        )}
        {(due.length > 0 || scheduledOpen) && (
          <button
            type="button"
            onClick={() => (scheduledOpen ? side.close() : openScheduled())}
            aria-label={`Scheduled, ${due.length}`}
            aria-pressed={scheduledOpen}
            title={due.includes("suggested") ? "A suggested schedule waits for you" : "Scheduled"}
            className={cn(iconClass("lg"), "relative aria-pressed:bg-ink-wash aria-pressed:text-ink")}
          >
            <CalendarClock size={18} strokeWidth={1.75} aria-hidden />
            {due.includes("suggested") && <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-signal" />}
          </button>
        )}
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
          moveFrom={task && !task.parentId ? task.projectId : undefined}
          // Replaces the entry, so Back does not return to the deleted task; at once, so its page never says it is gone.
          onDeleted={() => navigate("/", { replace: true, flushSync: true })}
          onUnread={hasResult ? markUnread : undefined}
          rename={task && { title: task.title, onRename: rename }}
          onFiles={folder ? () => side.open({ kind: "folder", path: folder }) : undefined}
          onBrowser={openBrowser}
          onScheduled={openScheduled}
          zen={zen}
          onLoaded={onLoaded}
        />
      </div>
      {/* The task's running apps: below the title on a phone, beside it on a wide screen. */}
      {open.length > 0 && (
        <div className="-mx-[var(--gutter)] flex basis-full items-center gap-1.5 overflow-x-auto px-[var(--gutter)] @lg:mx-0 @lg:max-w-1/2 @lg:basis-auto @lg:px-0">
          {open.map((a) => (
            <a key={a.id} href={a.url ?? undefined} target="_blank" rel="noreferrer" aria-disabled={!a.url} className={chipClass} title={a.url ? `Open ${a.name}` : "No address from here"}>
              <AppWindow size={14} strokeWidth={1.75} aria-hidden /> {a.name}
            </a>
          ))}
        </div>
      )}
    </header>
  );
}
