// A task's log: entries down one column, state on the rail, the composer pinned below.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useStickToBottom } from "use-stick-to-bottom";
import { ArrowDown, ChevronLeft, ChevronRight, CornerLeftUp, Globe, RotateCcw } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { parseTaskMessage, startsTurn, type Mode, type TaskItem, type TaskView, type ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useLiveView } from "../components/Shell.tsx";
import { useTaskGone } from "../lib/hooks.ts";
import { newTaskLink } from "../lib/nav.ts";
import { Composer } from "../components/Composer.tsx";
import { FormError } from "../components/Form.tsx";
import { sendAttached } from "../lib/attach.ts";
import { DayDivider, Entry, EntrySeq, Measure, TurnStart, TurnTime } from "../components/Entry.tsx";
import { dayLabel, dayNumber, useZone } from "../lib/time.ts";
import { Markdown } from "../components/Markdown.tsx";
import { TaskLink } from "../components/TaskLink.tsx";
import { StatusGlyph, type State } from "../components/Status.tsx";
import { Block, ToolLine, Disclosure, settledTool } from "../components/ToolLine.tsx";
import { Steps } from "../components/Steps.tsx";
import { ApprovalItem } from "../components/Slip.tsx";
import { StagedItem } from "../components/StagedItem.tsx";
import { ModeSwitch } from "../components/ModeSwitch.tsx";
import { UserEntry } from "../components/UserEntry.tsx";
import { TaskMenu } from "../components/TaskMenu.tsx";
import { ownershipPath, useProjects, useTasks } from "../lib/ownership.ts";
import { PostEntry } from "../components/Post.tsx";
import { TaskModel } from "../components/TaskModel.tsx";
import { Inspector } from "../components/Inspector.tsx";
import { ContextMeter } from "../components/ContextMeter.tsx";
import { TaskPanel } from "../components/TaskPanel.tsx";
import { LoadEarlier } from "../components/LoadEarlier.tsx";
import { FileLinks, usePanel } from "../lib/panel.ts";
import { STORED, useStored } from "../lib/stored.ts";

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
  const retry = useMutation({ mutationFn: async () => onRetry?.() });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-2 text-ink-3">No reply text</p>
      {onRetry && (
        <button type="button" onClick={() => retry.mutate()} className="press -mx-1.5 inline-flex items-center gap-1 rounded-1 px-1.5 text-2 text-ink-2">
          <RotateCcw size={12} strokeWidth={1.75} aria-hidden /> Retry
        </button>
      )}
      <FormError error={retry.error} />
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
  const message = item.source === "task" ? parseTaskMessage(item.text) : null;
  if (message)
    return (
      <Entry label="message" time={item.at}>
        <p className="text-2 text-ink-3">
          From <TaskLink path={`/t/${item.ref ?? message.taskId}`}>{message.title}</TaskLink>
        </p>
        <div className="pt-1 text-3 text-ink-2">
          <Markdown text={message.text} />
        </div>
      </Entry>
    );
  const [first, ...rest] = item.text.split("\n");
  const more = rest.join("\n").trim();
  return (
    <Entry label={item.source} {...(startsTurn(item) ? { time: item.at } : {})}>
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
            {open ? "Hide" : "Show"} {item.source === "child" ? "reply" : item.source === "schedule" ? "post" : "output"}
          </button>
          <Disclosure open={open} id={`notice-${item.seq}`}>
            {item.source === "child" || item.source === "schedule" ? (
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

type Retry = (seq: number, text: string) => Promise<void>;

export function LogItem({ item, onRetry, noReply, folder, zen }: { item: Exclude<TaskItem, ToolItem>; onRetry?: Retry; noReply?: { retry?: () => Promise<void> }; folder?: string; zen?: boolean }) {
  switch (item.kind) {
    case "user":
      return (
        <UserEntry
          text={item.text}
          at={item.at}
          {...(item.attachments ? { attachments: item.attachments } : {})}
          onRetry={onRetry && ((text) => onRetry(item.seq, text))}
          {...(folder ? { folder } : {})}
        />
      );
    case "assistant":
      return (
        // A step that only reasoned sits close to the calls it led to.
        <Entry state="done" {...(!item.text.trim() && !noReply ? { className: "[&>div:last-child]:pb-1" } : {})}>
          {!zen && item.thinking?.trim() && <Reasoning text={item.thinking} />}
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

/**
 * `input`: the row starts a turn (see startsTurn). `seq`: the item the row shows, for links to it; calls have none.
 * `at`: when an input or a reply was written.
 */
type Row = { key: string; node: ReactNode; input?: boolean; seq?: number; at?: number; reply?: boolean };

/** Consecutive finished calls fold into one line, except the group a live run is still adding to. Zen keeps only replies and what waits on the user. */
function rows(view: TaskView, onRetry?: Retry, folder?: string, zen?: boolean): Row[] {
  const out: Row[] = [];
  const items = view.items;
  for (let i = 0; i < items.length; ) {
    const item = items[i]!;
    if (item.kind !== "tool") {
      // The run ended on a step with only reasoning: offer to retry the last message.
      const lastUser = items.findLast((x) => x.kind === "user");
      const noReply = item.kind === "assistant" && i === items.length - 1 && !view.run && !item.text.trim() && !!item.thinking?.trim();
      const retry = onRetry && lastUser?.kind === "user" ? () => onRetry(lastUser.seq, lastUser.text) : undefined;
      i++;
      if (zen && item.kind === "assistant" && !item.text.trim() && !noReply) continue;
      out.push({
        key: `${item.kind}:${item.seq}`,
        input: startsTurn(item),
        seq: item.seq,
        ...(startsTurn(item) || item.kind === "assistant" ? { at: (item as { at: number }).at } : {}),
        ...(item.kind === "assistant" && item.text.trim() ? { reply: true } : {}),
        node: <LogItem item={item} onRetry={onRetry} zen={zen} {...(folder ? { folder } : {})} {...(noReply ? { noReply: retry ? { retry } : {} } : {})} />,
      });
      continue;
    }
    let j = i;
    while (j < items.length && items[j]!.kind === "tool") j++;
    const all = items.slice(i, j) as ToolItem[];
    const group = zen ? all.filter((t) => t.state === "waiting" || t.state === "staged") : all;
    const trailing = j === items.length && !!view.run;
    if (!zen && group.length >= 2 && !trailing && group.every(settledTool)) out.push({ key: `steps:${group[0]!.callId}`, node: <Steps items={group} /> });
    else
      for (const t of group) {
        const live = view.live?.tool?.callId === t.callId ? view.live.tool.output : undefined;
        out.push({ key: t.callId, node: t.state === "staged" ? <StagedItem item={t} /> : t.actionId ? <ApprovalItem item={t} live={live} /> : <ToolLine item={t} live={live} /> });
      }
    i = j;
  }
  return out;
}

/** A turn is an input (see startsTurn) and everything up to the next one; a log that opens without one starts with a turn of its own. */
function turns(list: Row[]): Row[][] {
  const out: Row[][] = [];
  for (const row of list) {
    if (row.input || !out.length) out.push([]);
    out.at(-1)!.push(row);
  }
  return out;
}

/** `folder`: the task's folder, where the files attached to its messages are. */
/** `zen`: tool calls and reasoning hidden, the run shown as one live line. */
export function Log({ view, onRetry, folder, zen }: { view: TaskView; onRetry?: Retry; folder?: string; zen?: boolean }) {
  const zone = useZone();
  const now = Date.now();
  const toolRunning = !zen && view.items.some((i) => i.kind === "tool" && (i.state === "running" || i.state === "queued"));
  const list = rows(view, onRetry, folder, zen);
  if (view.run && view.status === "running" && !toolRunning)
    list.push({
      key: "live",
      node: (
        <Entry state="running">
          {view.live?.text ? (
            <Markdown text={view.live.text} streaming />
          ) : (
            <p className="text-2 text-ink-2">
              {view.live?.thinking ? "Thinking" : "Running"} <Measure>{view.run.model}</Measure>
            </p>
          )}
        </Entry>
      ),
    });
  let lastDay: number | null = null;
  return turns(list).map((turn) => {
    const reply = turn.findIndex((r) => !r.input);
    const at = turn.find((r) => r.at !== undefined)?.at;
    // A day line where the day changes, and above the first turn unless it is today.
    const day = at === undefined ? lastDay : dayNumber(at, zone);
    const divider = at !== undefined && day !== lastDay && (lastDay !== null || day !== dayNumber(now, zone)) ? dayLabel(at, zone, now) : null;
    lastDay = day;
    return (
      <section key={turn[0]!.key} className="turn">
        {divider && <DayDivider label={divider} />}
        <TurnTime value={turn.findLast((r) => r.reply)?.at}>
          {turn.map((r, i) => (
            <TurnStart key={r.key} value={i === reply}>
              <EntrySeq value={r.seq}>{r.node}</EntrySeq>
            </TurnStart>
          ))}
        </TurnTime>
      </section>
    );
  });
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
function TaskGone() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center px-6 text-center">
      <p className="text-3 text-ink-2">This task no longer exists.</p>
      <Link {...newTaskLink()} className="press mt-3 rounded-1 px-3 py-1.5 text-3 text-ink">
        New task
      </Link>
    </div>
  );
}

// Long enough to spot the message once the page has scrolled to it.
const FOUND_MS = 2000;

/** On a /t/<id>#<seq> link: leaves the stick-to-bottom lock, centers that entry once it has rendered, and marks it briefly. */
function useScrollToSeq(content: { current: HTMLElement | null }, view: TaskView | null, stopScroll: () => void) {
  const { hash, key } = useLocation();
  const seq = /^#\d+$/.test(hash) ? hash.slice(1) : null;
  // Once per navigation, so a live run's later renders leave the reader where they are.
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!seq || !view || done.current === key) return;
    // A link to a call lands on the nearest entry before it.
    const el = [...(content.current?.querySelectorAll<HTMLElement>("[data-seq]") ?? [])].findLast((e) => Number(e.dataset.seq) <= Number(seq));
    // A target older than the window waits for its pages to be loaded by hand.
    if (!el) return;
    done.current = key;
    stopScroll();
    el.scrollIntoView({ block: "center" });
    el.dataset.found = "";
    setTimeout(() => delete el.dataset.found, FOUND_MS);
    // `view` retries a target the held window does not reach yet, once a page joins the items.
  }, [seq, key, view, content, stopScroll]);
}

/** Paged-back entries land above the reader: the viewport moves down by the height they added, so the entry they were on stays put. */
function useKeepPlaceOnPrepend(scroll: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>) {
  const held = useRef<{ top: number; height: number; first?: string } | null>(null);
  useLayoutEffect(() => {
    const h = held.current;
    const box = scroll.current;
    if (!h || !box) return;
    // A failed or dropped page leaves nothing new above, so the reading place is left alone.
    if (content.current?.querySelector<HTMLElement>("[data-seq]")?.dataset.seq === h.first) return;
    box.scrollTop = h.top + (box.scrollHeight - h.height);
    held.current = null;
  });
  return (load: () => Promise<void>) => {
    const box = scroll.current;
    if (box) held.current = { top: box.scrollTop, height: box.scrollHeight, first: content.current?.querySelector<HTMLElement>("[data-seq]")?.dataset.seq };
    return load();
  };
}

/** Keyed by task, so a draft, an open edit or the scroll position never carries into the next task. */
export function Task() {
  const { taskId = "" } = useParams();
  return <TaskPage key={taskId} taskId={taskId} />;
}

function TaskPage({ taskId }: { taskId: string }) {
  const { view, loadEarlier } = useLiveView();
  const gone = useTaskGone(taskId);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const tasks = useTasks();
  const projects = useProjects();
  const task = tasks.data?.find((t) => t.id === taskId);
  const side = usePanel();
  const [zen, setZen] = useStored(STORED.hideSteps);
  const path = ownershipPath(projects.data ?? [], tasks.data ?? [], { taskId });
  // A page loaded by hand joins the held items, which is a new first entry rather than a new stream.
  const still = useStaticBatch(`${taskId}:${view?.epoch ?? -1}:${view?.items[0]?.seq ?? 0}`);
  const { scrollRef, contentRef, isAtBottom, scrollToBottom, stopScroll } = useStickToBottom({ initial: "instant", resize: "instant" });
  const older = useKeepPlaceOnPrepend(scrollRef, contentRef);
  useScrollToSeq(contentRef, view, stopScroll);
  const state = view ? headerState(view) : null;

  async function remove({ deleteNotes }: { deleteNotes: boolean }) {
    await api.deleteTask(taskId, deleteNotes);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    // Replaces the entry, so Back does not return to the deleted task.
    navigate("/", { replace: true });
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

  const openBrowser = () => side.open({ kind: "browser" });
  const browsed = view?.items.some((i) => i.kind === "tool" && i.tool === "browser");
  const handingOver = view?.items.some((i) => i.kind === "tool" && i.tool === "browser" && i.args.action === "handover" && i.state === "waiting");

  if (gone) return <TaskGone />;

  return (
    <FileLinks.Provider value={folder ? { folder, open: (path) => side.open({ kind: "file", path }), browser: openBrowser } : null}>
      <div className="relative flex h-dvh">
        <div className="relative flex min-w-0 flex-1 flex-col">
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
            {(browsed || side.panel?.kind === "browser") && (
              <button
                type="button"
                onClick={() => (side.panel?.kind === "browser" ? side.close() : openBrowser())}
                aria-label="Browser"
                aria-pressed={side.panel?.kind === "browser"}
                title={handingOver ? "The browser waits for you" : "Browser"}
                className="press relative inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-2 aria-pressed:bg-ink-wash aria-pressed:text-ink"
              >
                <Globe size={16} strokeWidth={1.75} aria-hidden />
                {handingOver && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-signal" />}
              </button>
            )}
            {view && <Inspector context={view.context} />}
            {view && <ContextMeter view={view} onCompact={() => api.compact(taskId)} />}
            <TaskMenu
              taskId={taskId}
              path={path}
              live={!!view?.run}
              {...(task && !task.parentId && projects.data ? { move: { projects: projects.data, current: task.projectId, onMove: move } } : {})}
              onStop={() => api.stop(taskId)}
              onDelete={remove}
              {...(task ? { rename: { title: task.title, onRename: rename }, mode: { value: task.mode, onChange: setMode } } : {})}
              {...(folder ? { onFiles: () => side.open({ kind: "folder", path: folder }) } : {})}
              onBrowser={openBrowser}
              zen={{ on: zen, onChange: setZen }}
            />
          </header>
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
            <div ref={contentRef} data-static={still ? "" : undefined} className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-4">
              {view ? (
                <>
                  <LoadEarlier earlier={view.earlier} load={() => older(loadEarlier)} className="md:pl-[var(--margin)]" />
                  <Log view={view} zen={zen} onRetry={(seq, text) => api.retry(taskId, seq, text, crypto.randomUUID())} {...(folder ? { folder } : {})} />
                </>
              ) : (
                <p className="py-10 text-center text-2 text-ink-3">Loading</p>
              )}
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
              taskId={taskId}
              draft={taskId}
              running={!!view?.run}
              attach={!!folder}
              onSend={(text, files) => sendAttached(taskId, folder, text, files)}
              onStop={() => void api.stop(taskId)}
            />
          </div>
        </div>
        {side.panel && <TaskPanel taskId={taskId} items={view?.items ?? []} panel={side.panel} onOpen={side.open} onClose={side.close} />}
      </div>
    </FileLinks.Provider>
  );
}
