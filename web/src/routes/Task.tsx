// The task page: its header, the log, the composer pinned below, and the side panel.
import { cn } from "../lib/cn.ts";
import { floatClass } from "../lib/control.ts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useParams } from "react-router";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useStickToBottom } from "use-stick-to-bottom";
import { ArrowDown } from "lucide-react";
import { taskFolder, type Mode, type TaskSummary } from "@cortex/shared";
import { Composer } from "../components/Composer.tsx";
import { CONFIRM } from "../components/Confirm.tsx";
import { ContextMeter } from "../components/ContextMeter.tsx";
import { buttonClass } from "../components/Form.tsx";
import { Inspector } from "../components/Inspector.tsx";
import { useStop } from "../components/JobLog.tsx";
import { BrowserPicker } from "../components/BrowserPicker.tsx";
import { LoadEarlier } from "../components/LoadEarlier.tsx";
import { Log } from "../components/log/Log.tsx";
import { ModeSwitch } from "../components/ModeSwitch.tsx";
import { Empty, Loading, TabTitle } from "../components/Page.tsx";
import { useLiveView } from "../components/Shell.tsx";
import { Suggested } from "../components/Suggested.tsx";
import { TaskHeader } from "../components/TaskHeader.tsx";
import { TaskModel } from "../components/TaskModel.tsx";
import { TaskPanel } from "../components/TaskPanel.tsx";
import { api } from "../lib/api.ts";
import { sendAttached } from "../lib/attach.ts";
import { useMedia } from "../lib/hooks.ts";
import { newTaskLink } from "../lib/nav.ts";
import { taskTitle, useTasks } from "../lib/ownership.ts";
import { FileLinks, useKnownFiles, usePanel } from "../lib/panel.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { useKeepPlace, useScrollToLinked } from "../lib/threadScroll.ts";

// A snapshot (first load, reconnect, retry) renders statically; only entries that join afterwards animate in.
function useStaticBatch(key: string) {
  const [still, setStill] = useState(true);
  useEffect(() => {
    setStill(true);
    const t = setTimeout(() => setStill(false), 300);
    return () => clearTimeout(t);
  }, [key]);
  return still;
}

/** Tells core the task was seen while its page is in view, again for each new result and until core has heard. */
function useSeen(task: TaskSummary | undefined) {
  const visible = useSyncExternalStore(
    (on) => (document.addEventListener("visibilitychange", on), () => document.removeEventListener("visibilitychange", on)),
    () => document.visibilityState === "visible",
  );
  const { mutate } = useMutation({ mutationFn: api.seen, retry: true });
  const id = visible ? task?.id : undefined;
  const seq = task?.unseen ?? 0;
  // Sent with nothing unread too, since a notification can outlive what it told of.
  useEffect(() => void (id && mutate([{ id, seq }])), [id, seq, mutate]);
}

/** A task deleted elsewhere, or a stale link. */
function TaskGone() {
  return (
    <>
      <TabTitle title="No such task" />
      <Empty
        title="This task no longer exists."
        detail={
          <Link {...newTaskLink()} className={`${buttonClass()} mt-4`}>
            New task
          </Link>
        }
      />
    </>
  );
}

/** Keyed by task, so a draft, an open edit or the scroll position never carries into the next task. */
export function Task() {
  const { taskId = "" } = useParams();
  return <TaskPage key={taskId} taskId={taskId} />;
}

function TaskPage({ taskId }: { taskId: string }) {
  const { view, loadEarlier, gone } = useLiveView();
  const qc = useQueryClient();
  const confirming = useIsMutating({ mutationKey: CONFIRM }) > 0;
  const task = useTasks().data?.find((t) => t.id === taskId);
  const side = usePanel();
  useSeen(task);
  // Below xl the panel lies over the conversation, which then takes no focus.
  const covered = !useMedia("(min-width: 80rem)") && !!side.panel;
  const stop = useStop({ ids: [taskId] });
  const [zen, setZen] = useStored(STORED.hideSteps);
  const [loaded, setLoaded] = useState(false);
  // An earlier page joins the held items, which is a new first entry rather than a new stream.
  const still = useStaticBatch(`${taskId}:${view?.epoch ?? -1}:${view?.items[0]?.seq ?? 0}`);
  const { scrollRef, contentRef, isAtBottom, scrollToBottom, stopScroll } = useStickToBottom({ initial: "instant", resize: "instant" });
  const keepPlace = useKeepPlace(scrollRef, contentRef, view, isAtBottom);
  const linkedEarlier = useScrollToLinked(contentRef, view, stopScroll);

  async function setMode(mode: Mode) {
    await api.setTaskMode(taskId, mode);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  async function setBrowser(browser: string | null) {
    await api.setTaskBrowser(taskId, browser);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  const folder = task && taskFolder(task);
  const known = useKnownFiles(view?.items, folder);
  const links = folder ? { folder, known, open: (path: string, at?: string) => side.open({ kind: "file", path, at }), browser: () => side.open({ kind: "browser" }) } : null;

  // Deleted from this page, its dialog finishes and leads away.
  if (gone && !confirming) return <TaskGone />;

  return (
    <FileLinks.Provider value={links}>
      <TabTitle title={taskTitle(task)} />
      <div className="relative flex min-h-0 flex-1">
        <div className="@container relative flex min-w-0 flex-1 flex-col" inert={covered}>
          <TaskHeader taskId={taskId} task={task} view={view} side={side} folder={folder} zen={{ on: zen, onChange: setZen }} onLoaded={() => setLoaded(true)} />
          {view && <Inspector context={view.context} open={loaded} onOpenChange={setLoaded} />}
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto">
            <div ref={contentRef} data-static={still ? "" : undefined} className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-4">
              {view ? (
                <>
                  {/* Only once the reader leaves the bottom: the first frame, before the thread scrolls down, shows the top. */}
                  <LoadEarlier earlier={view.earlier} load={() => keepPlace(loadEarlier)} auto={!isAtBottom} want={linkedEarlier} className="md:pl-[var(--margin)]" />
                  <Log
                    view={view}
                    zen={zen}
                    onRetry={(seq, text) => api.retry(taskId, seq, text, crypto.randomUUID())}
                    onResume={() => api.resume(taskId)}
                    folder={folder}
                    onLoaded={() => setLoaded(true)}
                  />
                  {view.status !== "running" && <Suggested taskId={taskId} />}
                </>
              ) : (
                <Loading className="py-10 text-center" />
              )}
            </div>
          </div>
          {!isAtBottom && (
            <button
              type="button"
              onClick={() => scrollToBottom({ animation: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })}
              className={cn(floatClass, "press absolute bottom-28 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 px-3 py-1.5 text-2")}
            >
              <ArrowDown size={14} strokeWidth={1.75} aria-hidden /> Jump to latest
            </button>
          )}
          <div className="mx-auto grid w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pb-[max(1rem,var(--safe-bottom))] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
            <div className="max-md:hidden" />
            <Composer
              placeholder={view?.run ? "Add to this run" : "Reply"}
              taskId={taskId}
              draft={STORED.draft(taskId)}
              running={!!view?.run}
              attach={!!folder}
              onSend={async (text, files) => {
                await sendAttached(taskId, folder ?? null, text, files);
                void scrollToBottom("instant");
              }}
              onStop={() => stop.mutate()}
              stopping={stop.isPending}
              controls={
                task && (
                  <>
                    <ModeSwitch value={task.mode} onChange={setMode} />
                    <TaskModel task={task} running={!!view?.run} />
                    <BrowserPicker projectId={task.projectId} value={task.browser} onChange={setBrowser} quiet />
                    {view && <ContextMeter view={view} compacting={!!task.compacting} onCompact={() => api.compact(taskId)} />}
                  </>
                )
              }
            />
          </div>
        </div>
        {side.panel && <TaskPanel covering={covered} taskId={taskId} items={view?.items ?? []} panel={side.panel} side={side} />}
      </div>
    </FileLinks.Provider>
  );
}
