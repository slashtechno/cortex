// A task's log: entries down one column, state on the rail, the composer pinned below.
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useStickToBottom } from "use-stick-to-bottom";
import { AppWindow, ArrowDown, ChevronLeft, CornerLeftUp, Globe, Plug, RotateCcw } from "lucide-react";
import { cn, HOVER_REVEAL } from "../lib/cn.ts";
import { CopyButton } from "../components/CopyButton.tsx";
import { count, parseTaskMessage, startsTurn, viewState, type Mode, type TaskItem, type TaskView, type ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useLiveView } from "../components/Shell.tsx";
import { useTaskGone } from "../lib/hooks.ts";
import { newTaskLink } from "../lib/nav.ts";
import { Composer } from "../components/Composer.tsx";
import { chipClass, FormError, iconClass } from "../components/Form.tsx";
import { sendAttached } from "../lib/attach.ts";
import { DayDivider, Entry, EntrySeq, Measure, TurnStart, TurnTime } from "../components/Entry.tsx";
import { dayLabel, dayNumber, useZone } from "../lib/time.ts";
import { Markdown } from "../components/Markdown.tsx";
import { TaskLink } from "../components/TaskLink.tsx";
import { StatusGlyph } from "../components/Status.tsx";
import { Block, ToolLine, settledTool } from "../components/ToolLine.tsx";
import { Disclosure } from "../components/Fold.tsx";
import { ChildGroup } from "../components/ChildGroup.tsx";
import { Reasoning, Steps, type Step } from "../components/Steps.tsx";
import { ApprovalItem } from "../components/Slip.tsx";
import { WaitingList } from "../components/WaitingList.tsx";
import { messageNames } from "../lib/waiting.ts";
import { ModeSwitch } from "../components/ModeSwitch.tsx";
import { UserEntry } from "../components/UserEntry.tsx";
import { TaskMenu } from "../components/TaskMenu.tsx";
import { ownershipPath, projectNameOf, useProjects, useTasks } from "../lib/ownership.ts";
import { byPort, loopback } from "../lib/ports.ts";
import { Outputs } from "../components/Outputs.tsx";
import { TaskModel } from "../components/TaskModel.tsx";
import { Inspector } from "../components/Inspector.tsx";
import { ContextMeter } from "../components/ContextMeter.tsx";
import { TaskPanel } from "../components/TaskPanel.tsx";
import { LoadEarlier } from "../components/LoadEarlier.tsx";
import { FileLinks, useKnownFiles, usePanel } from "../lib/panel.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { useKeepPlace, useScrollToSeq } from "../lib/threadScroll.ts";
import { Loading } from "../components/Page.tsx";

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

/** A notice's first line; a job's output or a child's reply opens below it, and a schedule's details show at once. */
function NoticeEntry({ item }: { item: Extract<TaskItem, { kind: "notice" }> }) {
  const [open, setOpen] = useState(item.source === "schedule");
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
  return (
    <Entry label={item.source} {...(startsTurn(item) ? { time: item.at } : {})}>
      <NoticeBody item={item} open={open} onToggle={() => setOpen(!open)} />
    </Entry>
  );
}

type Notice = Extract<TaskItem, { kind: "notice" }>;

/** Several child tasks that ended together, as one entry with a line for each. */
function ChildNotices({ items }: { items: Notice[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Entry label="child" time={items[0]!.at}>
      <p className="text-2 text-ink-3">{count(items.length, "child task")} ended</p>
      <ul className="mt-1 grid gap-1.5">
        {items.map((n) => (
          <li key={n.seq}>
            <NoticeBody item={n} open={open === n.seq} onToggle={() => setOpen(open === n.seq ? null : n.seq)} />
          </li>
        ))}
      </ul>
    </Entry>
  );
}

/** A notice's first line, its link, and the rest behind Show. */
function NoticeBody({ item, open, onToggle }: { item: Notice; open: boolean; onToggle: () => void }) {
  const [first, ...rest] = item.text.split("\n");
  const more = rest.join("\n").trim();
  return (
    <>
      <p className="text-2 text-ink-2">
        {first}
        {item.ref && item.source === "child" && (
          <Link to={`/t/${item.ref}`} className="ml-2 font-mono text-1 text-ink-3 underline-offset-2 hover:underline">
            open child task
          </Link>
        )}
        {item.ref && item.source === "job" && <span className="ml-2 font-mono text-1 text-ink-3">{item.ref}</span>}
      </p>
      {more && (
        <>
          <button type="button" aria-expanded={open} onClick={onToggle} className="press -mx-1.5 mt-1 rounded-1 px-1.5 font-mono text-1 text-ink-3 pointer-coarse:min-h-8">
            {open ? "Hide" : "Show"} {item.source === "child" ? "reply" : item.source === "schedule" ? "details" : "output"}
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
    </>
  );
}

type Retry = (seq: number, text: string) => Promise<void>;

/** `hideReasoning`: steps hidden, or this reply's reasoning shown in the steps before it. */
export function LogItem({
  item,
  onRetry,
  noReply,
  folder,
  hideReasoning,
  final = true,
}: {
  item: Exclude<TaskItem, ToolItem>;
  /** A reply that ends its turn, which offers Copy. */
  final?: boolean;
  onRetry?: Retry;
  noReply?: { retry?: () => Promise<void> };
  folder?: string;
  hideReasoning?: boolean;
}) {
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
        <Entry state="done" {...(!item.text.trim() && !noReply ? { className: "[&>div:last-child]:pb-1" } : !final ? { className: "[&>div:last-child]:pb-2" } : {})}>
          {!hideReasoning && item.thinking?.trim() && <Reasoning text={item.thinking} />}
          {item.text.trim() && (
            <div className="group">
              <Markdown text={item.text} />
              {final && <CopyButton text={item.text} label="Copy reply" className={cn("-mb-2 -ml-2", HOVER_REVEAL)} />}
            </div>
          )}
          {noReply && <NoReply {...(noReply.retry ? { onRetry: noReply.retry } : {})} />}
        </Entry>
      );
    case "notice":
      return <NoticeEntry item={item} />;
    case "compact":
      return <CompactEntry summary={item.summary} {...(item.auto ? { auto: true } : {})} />;
    case "context":
      return (
        <Entry label="context">
          <p className="text-2 text-ink-2">
            Changed notes and skills loaded <span className="text-ink-3 tabular-nums">· {item.notes === 1 ? "1 note" : `${item.notes} notes`}</span>
          </p>
        </Entry>
      );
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
/** A call, or a step with reasoning and no text: what a finished turn folds into one "steps" line. */
const isStep = (i: TaskItem): i is Step => i.kind === "tool" || (i.kind === "assistant" && !i.text.trim());

function rows(view: TaskView, onRetry?: Retry, folder?: string, zen?: boolean): Row[] {
  const out: Row[] = [];
  const items = view.items;
  // Replies whose reasoning is shown in the steps before them.
  const folded = new Set<number>();
  for (let i = 0; i < items.length; ) {
    const item = items[i]!;
    // A finished stretch of calls and reasoning, not the one still running, folds into one line.
    if (!zen && isStep(item)) {
      let j = i;
      while (j < items.length && isStep(items[j]!)) j++;
      // A run that ended on reasoning alone keeps it visible, with Retry.
      if (j === items.length && !view.run && items[j - 1]!.kind === "assistant") j--;
      const trailing = j === items.length && !!view.run;
      // Up to a call that is not settled, such as one waiting for approval, which stays in view.
      const open = items.slice(i, j).findIndex((x) => x.kind === "tool" && !settledTool(x));
      const run = items.slice(i, open < 0 ? j : i + open) as Step[];
      const calls = run.filter((x): x is ToolItem => x.kind === "tool");
      if (calls.length && run.length > 1 && !trailing) {
        j = i + run.length;
        // The reply after the steps keeps its text; its reasoning joins them, so the turn shows one fold.
        const reply = items[j];
        if (reply?.kind === "assistant" && reply.thinking?.trim()) {
          run.push({ ...reply, text: "" });
          folded.add(reply.seq);
        }
        out.push({ key: `steps:${run[0]!.kind === "tool" ? run[0]!.callId : run[0]!.seq}`, node: <Steps items={run} /> });
        i = j;
        continue;
      }
    }
    // Children that ended one after another read as one entry.
    if (item.kind === "notice" && item.source === "child" && !item.nudge) {
      let j = i;
      while (j < items.length && items[j]!.kind === "notice" && (items[j] as Notice).source === "child" && !(items[j] as Notice).nudge) j++;
      if (j - i > 1) {
        const run = items.slice(i, j) as Notice[];
        out.push({ key: `children:${item.seq}`, input: startsTurn(item), seq: item.seq, at: item.at, node: <ChildNotices items={run} /> });
        i = j;
        continue;
      }
    }
    if (item.kind !== "tool") {
      // The run ended on a step with only reasoning: offer to retry the last message.
      const lastUser = items.findLast((x) => x.kind === "user");
      const noReply = item.kind === "assistant" && i === items.length - 1 && !view.run && !item.text.trim() && !!item.thinking?.trim();
      const retry = onRetry && lastUser?.kind === "user" ? () => onRetry(lastUser.seq, lastUser.text) : undefined;
      // The turn's last word, after the run ends: narration between steps gets no Copy, so it takes no room.
      const next = items.slice(i + 1).find((x) => x.kind === "user" || x.kind === "tool" || (x.kind === "assistant" && x.text.trim()));
      const final = item.kind === "assistant" && next?.kind !== "tool" && next?.kind !== "assistant" && !(view.run && !next);
      i++;
      if (zen && ((item.kind === "assistant" && !item.text.trim() && !noReply) || item.kind === "context")) continue;
      out.push({
        key: `${item.kind}:${item.seq}`,
        input: startsTurn(item),
        seq: item.seq,
        ...(startsTurn(item) || item.kind === "assistant" ? { at: (item as { at: number }).at } : {}),
        ...(item.kind === "assistant" && item.text.trim() ? { reply: true } : {}),
        node: (
          <LogItem item={item} onRetry={onRetry} final={final} hideReasoning={zen || folded.has(item.seq)} {...(folder ? { folder } : {})} {...(noReply ? { noReply: retry ? { retry } : {} } : {})} />
        ),
      });
      continue;
    }
    let j = i;
    while (j < items.length && items[j]!.kind === "tool") j++;
    const all = items.slice(i, j) as ToolItem[];
    const group = zen ? all.filter((t) => t.state === "waiting") : all;
    for (let k = 0; k < group.length; ) {
      const t = group[k]!;
      // Child tasks started together read as one block while they work.
      let end = k;
      while (end < group.length && group[end]!.child && !group[end]!.actionId) end++;
      if (end - k > 1) {
        out.push({ key: `children:${t.callId}`, node: <ChildGroup items={group.slice(k, end)} /> });
        k = end;
        continue;
      }
      const live = view.live?.tool?.callId === t.callId ? view.live.tool.output : undefined;
      out.push({ key: t.callId, node: t.actionId && t.state !== "staged" ? <ApprovalItem item={t} live={live} /> : <ToolLine item={t} live={live} /> });
      k++;
    }
    i = j;
  }
  // Every call still held is from since the user last wrote, as a message expires the rest, so they make one list.
  const held = view.items.filter((t): t is ToolItem => t.kind === "tool" && t.state === "staged" && !t.decision && !!t.actionId);
  if (held.length) out.push({ key: `held:${held[0]!.callId}`, node: <WaitingList items={held} names={messageNames(view.items)} /> });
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
  const grouped = turns(list);
  const starts = grouped.map((t) => (t[0]!.input ? t[0]!.seq! : Number.NEGATIVE_INFINITY));
  return grouped.map((turn, n) => {
    // A finished turn ends with the files it wrote; the turn still running has not finished writing.
    const live = n === grouped.length - 1 && !!view.run;
    const from = starts[n]!;
    const to = starts[n + 1] ?? Number.POSITIVE_INFINITY;
    const files = live ? [] : [...new Set(view.items.flatMap((i) => (i.kind === "tool" && i.seq >= from && i.seq < to ? (i.filesChanged ?? []) : [])))];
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
          {files.length > 0 && <Outputs files={files} />}
        </TurnTime>
      </section>
    );
  });
}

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
  const [loaded, setLoaded] = useState(false);
  const path = ownershipPath(projects.data ?? [], tasks.data ?? [], { taskId });
  // An earlier page joins the held items, which is a new first entry rather than a new stream.
  const still = useStaticBatch(`${taskId}:${view?.epoch ?? -1}:${view?.items[0]?.seq ?? 0}`);
  const { scrollRef, contentRef, isAtBottom, scrollToBottom, stopScroll } = useStickToBottom({ initial: "instant", resize: "instant" });
  const keepPlace = useKeepPlace(scrollRef, contentRef, view, isAtBottom);
  const linkedEarlier = useScrollToSeq(contentRef, view, stopScroll);
  const state = view && view.status !== "idle" ? viewState(view.status) : null;
  const project = task ? projectNameOf(projects.data, task.projectId) : null;
  // Ports change without a task event, so they are read again while the task is open.
  const activity = useQuery({ queryKey: ["activity"], queryFn: api.activity, refetchInterval: 15_000 });
  const apps = useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: 15_000 });
  // The task's running apps open by name; a port one of them serves is not listed again.
  const mine = apps.data?.filter((a) => a.taskId === taskId && a.state !== "stopped") ?? [];
  const ports = byPort(activity.data?.listeners.filter((l) => l.taskId === taskId && !mine.some((a) => a.port === l.port)) ?? []);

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
  const parent = task?.parentId ? (tasks.data?.find((t) => t.id === task.parentId) ?? { id: task.parentId, title: "" }) : null;
  const folder = task && slug ? `projects/${slug}/${task.parentId ?? task.id}` : null;

  async function move(projectId: string) {
    await api.moveTask(taskId, projectId);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  }

  const openBrowser = () => side.open({ kind: "browser" });
  const browsed = view?.items.some((i) => i.kind === "tool" && i.tool === "browser");
  const handingOver = view?.items.some((i) => i.kind === "tool" && i.tool === "browser" && i.args.action === "handover" && i.state === "waiting");

  const known = useKnownFiles(view?.items, folder);
  const links = folder ? { folder, known, open: (path: string, line?: number) => side.open(line ? { kind: "file", path, line } : { kind: "file", path }), browser: openBrowser } : null;

  if (gone) return <TaskGone />;

  return (
    <FileLinks.Provider value={links}>
      <div className="relative flex min-h-0 flex-1">
        <div className="@container relative flex min-w-0 flex-1 flex-col">
          {/* Sized by the conversation's width, which the side panel narrows, not the screen's. */}
          <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-rule px-[var(--gutter)] py-2 @3xl:h-14 @3xl:flex-nowrap @3xl:py-0">
            <Link to="/tasks" aria-label="Tasks" className={cn(iconClass("lg"), "-ml-2 text-ink-2 md:hidden")}>
              <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
            </Link>
            <p className="flex min-w-0 flex-1 items-center text-3" title={path}>
              {parent && (
                // A child's parent, as a crumb before its own title; a phone keeps only the arrow.
                <Link
                  to={`/t/${parent.id}`}
                  title={`Parent task: ${parent.title || "Untitled"}`}
                  className="press -ml-1 inline-flex min-w-0 shrink items-center gap-1 rounded-1 px-1 py-0.5 text-ink-2"
                >
                  <CornerLeftUp size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
                  <span className="max-w-48 truncate @max-xl:sr-only">{parent.title || "Untitled"}</span>
                  <span aria-hidden className="text-ink-3 @max-xl:hidden">
                    /
                  </span>
                </Link>
              )}
              <span className="min-w-0 truncate font-medium text-ink">{task?.title || "Untitled"}</span>
              {project && !parent && <span className="shrink-0 text-ink-3 @max-3xl:hidden">&nbsp;· {project}</span>}
            </p>
            {state && <StatusGlyph state={state} withWord className="shrink-0" />}
            <div className="@3xl:order-last">
              <TaskMenu
                taskId={taskId}
                path={path}
                live={!!view?.run}
                {...(task && !task.parentId && projects.data ? { move: { projects: projects.data, current: task.projectId, onMove: move } } : {})}
                onStop={() => api.stop(taskId)}
                onDelete={remove}
                {...(task ? { rename: { title: task.title, onRename: rename } } : {})}
                {...(folder ? { onFiles: () => side.open({ kind: "folder", path: folder }) } : {})}
                onBrowser={openBrowser}
                zen={{ on: zen, onChange: setZen }}
                onLoaded={() => setLoaded(true)}
              />
            </div>
            {/* Only what the task has opened: its ports and its browser. Below the title on a phone, beside it on a wide screen. */}
            {(mine.length > 0 || ports.length > 0 || browsed || side.panel?.kind === "browser") && (
              <div className="-mx-[var(--gutter)] flex basis-full items-center gap-1.5 overflow-x-auto px-[var(--gutter)] @3xl:mx-0 @3xl:basis-auto @3xl:px-0">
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
                {(browsed || side.panel?.kind === "browser") && (
                  <button
                    type="button"
                    onClick={() => (side.panel?.kind === "browser" ? side.close() : openBrowser())}
                    aria-pressed={side.panel?.kind === "browser"}
                    title={handingOver ? "The browser waits for you" : undefined}
                    className={cn(chipClass, "relative")}
                  >
                    <Globe size={14} strokeWidth={1.75} aria-hidden /> Browser
                    {handingOver && <span aria-hidden className="size-2 rounded-full bg-signal" />}
                  </button>
                )}
              </div>
            )}
          </header>
          {view && <Inspector context={view.context} open={loaded} onOpenChange={setLoaded} />}
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto">
            <div ref={contentRef} data-static={still ? "" : undefined} className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-4">
              {view ? (
                <>
                  {/* Only once the reader leaves the bottom: the first frame, before the thread scrolls down, shows the top. */}
                  <LoadEarlier earlier={view.earlier} load={() => keepPlace(loadEarlier)} auto={!isAtBottom} want={linkedEarlier} className="md:pl-[var(--margin)]" />
                  <Log view={view} zen={zen} onRetry={(seq, text) => api.retry(taskId, seq, text, crypto.randomUUID())} {...(folder ? { folder } : {})} />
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
              className="press absolute bottom-28 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-2 border border-rule-strong bg-raised px-3 py-1.5 text-2 shadow-float"
            >
              <ArrowDown size={14} strokeWidth={1.75} aria-hidden /> Jump to latest
            </button>
          )}
          <div className="mx-auto grid w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pb-[max(1rem,env(safe-area-inset-bottom))] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
            <div className="max-md:hidden" />
            <Composer
              placeholder={view?.run ? "Add to this run" : "Reply"}
              taskId={taskId}
              draft={taskId}
              running={!!view?.run}
              attach={!!folder}
              onSend={(text, files) => sendAttached(taskId, folder, text, files)}
              onStop={() => void api.stop(taskId)}
              controls={
                task && (
                  <>
                    <ModeSwitch value={task.mode} onChange={setMode} />
                    <TaskModel task={task} running={!!view?.run} />
                    {view && <ContextMeter view={view} onCompact={() => api.compact(taskId)} />}
                  </>
                )
              }
            />
          </div>
        </div>
        {side.panel && <TaskPanel taskId={taskId} items={view?.items ?? []} panel={side.panel} onOpen={side.open} onUp={side.up} onClose={side.close} />}
      </div>
    </FileLinks.Provider>
  );
}
