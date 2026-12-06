// A task's log: entries down one column, state on the rail, the composer pinned below.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStickToBottom } from "use-stick-to-bottom";
import { ArrowDown, ChevronLeft, ChevronRight, CornerLeftUp, RotateCcw } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { Mode, TaskItem, TaskView, ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useLiveView } from "../components/Shell.tsx";
import { newTaskLink } from "../lib/nav.ts";
import { Composer } from "../components/Composer.tsx";
import { uploadAttached, withAttached } from "../lib/attach.ts";
import { Entry, Measure } from "../components/Entry.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { StatusGlyph, type State } from "../components/Status.tsx";
import { Block, ToolLine, Disclosure, settledTool } from "../components/ToolLine.tsx";
import { Steps } from "../components/Steps.tsx";
import { ApprovalItem } from "../components/Slip.tsx";
import { StagedItem } from "../components/StagedItem.tsx";
import { ModeSwitch } from "../components/ModeSwitch.tsx";
import { UserEntry } from "../components/UserEntry.tsx";
import { TaskMenu } from "../components/TaskMenu.tsx";
import { ownershipPath, useProjects } from "../lib/ownership.ts";
import { PostEntry } from "../components/Post.tsx";
import { TaskModel } from "../components/TaskModel.tsx";
import { Inspector } from "../components/Inspector.tsx";
import { ContextMeter } from "../components/ContextMeter.tsx";

function CompactEntry({ summary, auto }: { summary: string; auto?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Entry label="context">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 rounded-1 px-1.5 text-left text-2 text-ink-2">
        {auto ? "Context was nearly full: compacted into a summary" : "Context compacted into a summary"} <span className="text-ink-3">· {open ? "Hide" : "Show"}</span>
      </button>
      <Disclosure open={open} id="summary">
        <div className="pt-2 text-3 text-ink-2">
          <Markdown text={summary} />
        </div>
      </Disclosure>
    </Entry>
  );
}

/** The model's reasoning for a step, folded under one line. */
function Reasoning({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex items-center gap-1.5 rounded-1 px-1.5 font-mono text-1 text-ink-3">
        <ChevronRight size={12} strokeWidth={1.75} aria-hidden className={cn("transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        Reasoning
      </button>
      <Disclosure open={open} id={`reasoning-${text.length}`}>
        <p className="mt-1 border-l border-rule pl-3 text-2 whitespace-pre-wrap text-ink-3">{text}</p>
      </Disclosure>
    </div>
  );
}

/** A reply that was only reasoning and ended the run: said plainly, with Retry. */
function NoReply({ onRetry }: { onRetry?: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-2 text-ink-3">No reply text</p>
      {onRetry && (
        <button type="button" onClick={() => onRetry().catch((e: Error) => setError(e.message))} className="press -mx-1.5 inline-flex items-center gap-1 rounded-1 px-1.5 text-2 text-ink-2">
          <RotateCcw size={12} strokeWidth={1.75} aria-hidden /> Retry
        </button>
      )}
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}

/** A notice's first line; a job's output or a child's reply opens below it. */
function NoticeEntry({ item }: { item: Extract<TaskItem, { kind: "notice" }> }) {
  const [open, setOpen] = useState(false);
  if (item.nudge)
    return (
      <Entry label="system">
        <p className="text-2 text-ink-3">Asked the model to reply.</p>
      </Entry>
    );
  const [first, ...rest] = item.text.split("\n");
  const more = rest.join("\n").trim();
  return (
    <Entry label={item.source}>
      <p className="text-2 text-ink-2">
        {first}
        {item.ref && item.source === "child" && (
          <Link to={`/t/${item.ref}`} className="ml-2 font-mono text-1 text-ink-3 underline-offset-2 hover:underline">
            open child task
          </Link>
        )}
        {item.ref && item.source === "job" && (
          <Link to={`/activity#${item.ref}`} className="ml-2 font-mono text-1 text-ink-3 underline-offset-2 hover:underline">
            {item.ref}
          </Link>
        )}
      </p>
      {more && (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 mt-1 rounded-1 px-1.5 font-mono text-1 text-ink-3">
            {open ? "Hide" : "Show"} {item.source === "child" ? "reply" : item.source === "wake" ? "post" : "output"}
          </button>
          <Disclosure open={open} id={`notice-${item.seq}`}>
            {item.source === "child" || item.source === "wake" ? (
              <div className="pt-2 text-3 text-ink-2">
                <Markdown text={more} />
              </div>
            ) : (
              <Block label="output">{more}</Block>
            )}
          </Disclosure>
        </>
      )}
    </Entry>
  );
}

export function LogItem({ item, onRetry, noReply }: { item: Exclude<TaskItem, ToolItem>; onRetry?: (seq: number, text: string) => Promise<void>; noReply?: { retry?: () => Promise<void> } }) {
  switch (item.kind) {
    case "user":
      return <UserEntry text={item.text} onRetry={onRetry && ((text) => onRetry(item.seq, text))} />;
    case "assistant":
      return (
        <Entry state="done">
          {item.thinking?.trim() && <Reasoning text={item.thinking} />}
          {item.text.trim() && <Markdown text={item.text} />}
          {noReply && <NoReply {...(noReply.retry ? { onRetry: noReply.retry } : {})} />}
        </Entry>
      );
    case "notice":
      return <NoticeEntry item={item} />;
    case "compact":
      return <CompactEntry summary={item.summary} {...(item.auto ? { auto: true } : {})} />;
    case "post":
      return <PostEntry item={item} />;
    case "error":
      return (
        <Entry label="error" state="failed">
          <p className="flex items-start gap-2 text-3 text-fail">
            <StatusGlyph state="failed" />
            {item.text}
          </p>
        </Entry>
      );
  }
}

/** Consecutive finished calls fold into one line, except the group a live run is still adding to. */
function render(view: TaskView, onRetry?: (seq: number, text: string) => Promise<void>): ReactNode[] {
  const out: ReactNode[] = [];
  const items = view.items;
  for (let i = 0; i < items.length; ) {
    const item = items[i]!;
    if (item.kind !== "tool") {
      // The run ended on a step with only reasoning: offer to retry the last message.
      const lastUser = items.findLast((x) => x.kind === "user");
      const noReply = item.kind === "assistant" && i === items.length - 1 && !view.run && !item.text.trim() && !!item.thinking?.trim();
      const retry = onRetry && lastUser?.kind === "user" ? () => onRetry(lastUser.seq, lastUser.text) : undefined;
      out.push(<LogItem key={`${item.kind}:${item.seq}`} item={item} onRetry={onRetry} {...(noReply ? { noReply: retry ? { retry } : {} } : {})} />);
      i++;
      continue;
    }
    let j = i;
    while (j < items.length && items[j]!.kind === "tool") j++;
    const group = items.slice(i, j) as ToolItem[];
    const trailing = j === items.length && !!view.run;
    if (group.length >= 2 && !trailing && group.every(settledTool)) out.push(<Steps key={`steps:${group[0]!.callId}`} items={group} />);
    else
      for (const t of group) {
        const live = view.live?.tool?.callId === t.callId ? view.live.tool.output : undefined;
        out.push(t.state === "staged" ? <StagedItem key={t.callId} item={t} /> : t.actionId ? <ApprovalItem key={t.callId} item={t} live={live} /> : <ToolLine key={t.callId} item={t} live={live} />);
      }
    i = j;
  }
  return out;
}

export function Log({ view, onRetry }: { view: TaskView; onRetry?: (seq: number, text: string) => Promise<void> }) {
  const toolRunning = view.items.some((i) => i.kind === "tool" && (i.state === "running" || i.state === "queued"));
  return (
    <>
      {render(view, onRetry)}
      {view.run && view.status === "running" && !toolRunning && (
        <Entry label={<span className="text-ink-2">run</span>} state="running">
          {view.live?.text ? (
            <Markdown text={view.live.text} streaming />
          ) : (
            <p className="text-2 text-ink-2">
              {view.live?.thinking ? "Thinking" : "Running"} <Measure>{view.run.model}</Measure>
            </p>
          )}
        </Entry>
      )}
    </>
  );
}

const headerState = (v: TaskView): State | null => (v.status === "waiting" ? "waiting" : v.status === "running" ? "running" : v.status === "error" ? "failed" : null);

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

/** A task deleted elsewhere, or a stale link. */
export function TaskGone() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center px-6 text-center">
      <p className="text-3 text-ink-2">This task no longer exists.</p>
      <Link {...newTaskLink()} className="press mt-3 rounded-1 px-3 py-1.5 text-3 text-ink">
        New task
      </Link>
    </div>
  );
}

export function Task() {
  const { taskId = "" } = useParams();
  const { view } = useLiveView();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const projects = useProjects();
  const task = tasks.data?.find((t) => t.id === taskId);
  const path = ownershipPath(projects.data ?? [], tasks.data ?? [], { taskId });
  const still = useStaticBatch(`${taskId}:${view?.epoch ?? -1}`);
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
  const state = view ? headerState(view) : null;

  async function remove({ archiveNotes }: { archiveNotes: boolean }) {
    await api.deleteTask(taskId, archiveNotes);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    navigate("/");
  }

  async function rename(title: string) {
    await api.renameTask(taskId, title);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  async function setMode(mode: Mode) {
    await api.setTaskMode(taskId, mode);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  // A child task works in its parent's folder.
  const slug = projects.data?.find((p) => p.id === task?.projectId)?.slug;
  const folder = task && slug ? `projects/${slug}/${task.parentId ?? task.id}` : null;

  async function move(projectId: string) {
    await api.moveTask(taskId, projectId);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  if (tasks.data && !task) return <TaskGone />;

  return (
    <div className="relative flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)]">
        <Link to="/tasks" aria-label="Tasks" className="press -ml-2 inline-flex size-9 items-center justify-center rounded-1 text-ink-2 md:hidden">
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
        </Link>
        {task?.parentId && (
          <Link to={`/t/${task.parentId}`} aria-label="Parent task" title="Parent task" className="press inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-2">
            <CornerLeftUp size={16} strokeWidth={1.75} aria-hidden />
          </Link>
        )}
        <p className="min-w-0 flex-1 truncate font-mono text-1 text-ink-3" title={path}>
          <span className="max-md:hidden">{path}</span>
          <span className="text-2 text-ink-2 md:hidden">{task?.title || "Untitled"}</span>
        </p>
        {state && <StatusGlyph state={state} withWord className="shrink-0 max-sm:[&>span:last-child]:sr-only" />}
        {task && <ModeSwitch className="max-sm:hidden" value={task.mode} onChange={setMode} />}
        {task && <TaskModel task={task} running={!!view?.run} />}
        {view && <Inspector context={view.context} />}
        {view && <ContextMeter view={view} onCompact={() => api.compact(taskId)} />}
        <TaskMenu
          taskId={taskId}
          path={path}
          live={!!view?.run}
          {...(task && !task.parentId && projects.data ? { move: { projects: projects.data, current: task.projectId, onMove: move } } : {})}
          onStop={() => api.stop(taskId)}
          onCompact={() => api.compact(taskId)}
          onDelete={remove}
          {...(task ? { rename: { title: task.title, onRename: rename }, mode: { value: task.mode, onChange: setMode } } : {})}
          {...(folder ? { folder } : {})}
        />
      </header>
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto">
        <div ref={contentRef} data-static={still ? "" : undefined} className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-4">
          {view ? <Log view={view} onRetry={(seq, text) => api.retry(taskId, seq, text, crypto.randomUUID())} /> : <p className="py-10 text-center text-2 text-ink-3">Loading</p>}
        </div>
      </div>
      {!isAtBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom({ animation: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })}
          className="press absolute bottom-28 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-2 border border-rule-strong bg-raised px-3 py-1.5 text-2 shadow-float"
        >
          <ArrowDown size={14} strokeWidth={1.75} aria-hidden /> Jump to latest
        </button>
      )}
      <div className="mx-auto grid w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pb-[max(1rem,env(safe-area-inset-bottom))] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
        <div className="max-md:hidden" />
        <Composer
          placeholder="Reply"
          running={!!view?.run}
          attach={!!folder}
          onSend={async (text, files) => api.send(taskId, withAttached(text, folder ? await uploadAttached(folder, files) : []), crypto.randomUUID())}
          onStop={() => void api.stop(taskId)}
        />
      </div>
    </div>
  );
}
