// One tool call as one mono line; the chevron opens its arguments and output.
import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Chevron, Disclosure } from "./Fold.tsx";
import { shortNames } from "../lib/files.ts";
import { cn } from "../lib/cn.ts";
import { STATE_WORD, continuesHere, describeTiming, taskRef, taskSeq, type ToolItem } from "@cortex/shared";
import { duration, elapsed, count } from "../lib/format.ts";
import { toolView, type Stat } from "../lib/toolView.ts";
import { Code } from "./code/Code.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";
import { mailCall, type MailCall } from "@cortex/shared";
import { Entry, Measure } from "./Entry.tsx";
import type { State } from "./Status.tsx";
import { useTasks, useNeeds } from "../lib/ownership.ts";
import { JOB_WORD, JobLogTail, StopButton } from "./JobLog.tsx";
import { FileLink } from "./FileLink.tsx";
import { useFileLinks } from "../lib/panel.ts";
import { useNow } from "../lib/hooks.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import { hm, useZone } from "../lib/time.ts";
import { CopyButton } from "./CopyButton.tsx";
import { ChildAsks } from "./ChildAsks.tsx";

/** A call that started a job or child task stays running on the rail until that ends. */
export const toolState = (t: ToolItem): State =>
  t.state === "running" || t.job?.state === "running" || t.child?.state === "running"
    ? "running"
    : t.state === "waiting" || (t.state === "staged" && !t.decision)
      ? "waiting"
      : t.state === "error" || t.job?.state === "failed" || t.job?.state === "lost" || t.child?.state === "failed"
        ? "failed"
        : t.state === "ok"
          ? "done"
          : "idle";

/** Whether the child task a call started waits on the user, so the line says so rather than Running. */
function useChildWaits(t: ToolItem): boolean {
  const needs = useNeeds(t.child?.state === "running");
  return t.child?.state === "running" && !!needs.data?.tasks.some((w) => w.taskId === t.child!.id);
}

/** Whether a finished call may fold into a "steps" line: not while its job or child still runs. */
export const settledTool = (t: ToolItem) => (t.state === "ok" || t.state === "error") && t.job?.state !== "running" && t.child?.state !== "running";

/** "Running · 12s" once a running line has taken a moment. */
const runningFor = (since: number | undefined, now: number) => (since && now - since >= QUICK_MS ? `Running · ${duration(Math.floor((now - since) / 1000) * 1000)}` : "Running");

const CHILD_WORD = { done: "Done", failed: "Failed", stopped: "Stopped" } as const;

function jobOutcome(j: NonNullable<ToolItem["job"]>, since: number | undefined, now: number): string {
  if (j.state === "running") return runningFor(since, now);
  if (j.state === "stopped") return j.ms === undefined ? "Stopped" : `Stopped · ${duration(j.ms)}`;
  if (j.state === "lost") return "Lost";
  return [`exit ${j.exitCode ?? "?"}`, j.ms === undefined ? null : duration(j.ms)].filter(Boolean).join(" · ");
}

/** A step this quick says nothing at the right edge; its time is in the details. */
const QUICK_MS = 1000;

/** What the right edge says: the time a slow step took, or what happened instead; `now` is the time a running line measures to. */
function outcome(t: ToolItem, now: number): string {
  if (t.job) return jobOutcome(t.job, t.startedAt, now);
  if (t.child) {
    if (t.child.state === "running") return runningFor(t.startedAt, now);
    const took = t.startedAt && t.childEndedAt ? t.childEndedAt - t.startedAt : null;
    return took === null || took < QUICK_MS ? CHILD_WORD[t.child.state] : `${CHILD_WORD[t.child.state]} · ${duration(took)}`;
  }
  if (t.state === "staged") return t.decision === "denied" ? "Denied" : t.decision === "expired" ? "Not run" : STATE_WORD.waiting;
  if (t.decision === "denied") return isHandover(t) ? "Skipped" : "Denied";
  if (t.decision === "expired") return "Not run";
  if (t.maybeRan) return "May have run";
  if (t.state === "waiting") return STATE_WORD.waiting;
  if (t.state === "queued") return t.decision === "approved" ? "Approved" : "Queued";
  if (t.state === "running") return runningFor(t.startedAt, now);
  const ms = elapsed(t);
  if (t.state === "error") return ms === null || ms < QUICK_MS ? "Failed" : `Failed · ${duration(ms)}`;
  return ms === null || ms < QUICK_MS ? "" : duration(ms);
}

export function ToolArgs({ item }: { item: ToolItem }) {
  const a = item.args;
  if (item.tool === "bash")
    return (
      <>
        <Block label="command">{String(a.command ?? "")}</Block>
        {Array.isArray(a.secrets) && a.secrets.length > 0 && (
          <p className="mt-2 text-2 text-ink-3">
            Secrets · <span className="text-ink-2">{a.secrets.map(String).join(", ")}</span>
          </p>
        )}
      </>
    );
  const mail = mailCall(item);
  if (mail) return <MailArgs mail={mail} />;
  if (item.tool === "write")
    return (
      <CodeBlock label={`content · ${String(a.path ?? "")}`} copy={String(a.content ?? "")}>
        <Code name={String(a.path ?? "")} text={String(a.content ?? "")} />
      </CodeBlock>
    );
  if (item.tool === "schedule") return <ScheduleArgs a={a} />;
  if (item.tool === "edit")
    return (
      <CodeBlock label={`change · ${String(a.path ?? "")}`} copy={String(a.new_text ?? "")}>
        {/* A fragment, not the file: its line numbers would mislead, and each side ends a line so no end-of-file note shows. */}
        <Code name={String(a.path ?? "")} before={`${String(a.old_text ?? "")}\n`} text={`${String(a.new_text ?? "")}\n`} numbers={false} />
      </CodeBlock>
    );
  // A read names its file in the line; its output is the file, shown below.
  if (item.tool === "read") return null;
  return <Block label="arguments">{JSON.stringify(a, null, 2)}</Block>;
}

/** The arguments each preview shows in full; a call with only these needs no raw view. Schedules and mail are reformatted, so they always offer one. */
const SHOWN: Record<string, string[]> = { bash: ["command", "secrets"], write: ["path", "content"], edit: ["path", "old_text", "new_text"] };

/** The arguments as sent, behind a toggle, for a call whose preview reformats them or leaves some out. */
export function RawArgs({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = SHOWN[item.tool];
  if (shown ? Object.keys(item.args).every((k) => shown.includes(k)) : item.tool !== "schedule" && !mailCall(item)) return null;
  return (
    <div className="mt-2">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="press inline-flex items-center gap-1 rounded-1 text-2 text-ink-3">
        <Chevron open={open} size={12} />
        Arguments as sent
      </button>
      <Disclosure open={open} id={id}>
        <div className="mt-1 max-h-72 overflow-auto">
          <Pre>{JSON.stringify(item.args, null, 2)}</Pre>
        </div>
      </Disclosure>
    </div>
  );
}

/** A message as it will go out: every recipient, the subject and the whole body. */
function MailArgs({ mail }: { mail: MailCall }) {
  const rows: [string, string | undefined][] = [
    ["to", mail.verb === "deliver_to_self" ? "your Inbox" : mail.to],
    ["cc", mail.cc],
    ["bcc", mail.bcc],
    ["subject", mail.subject],
    ["replies to", mail.replyTo],
    ["forwards", mail.forward && `${mail.forward}, its text quoted below`],
  ];
  return (
    <>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
        {rows.map(([k, v]) =>
          v ? (
            <Fragment key={k}>
              <dt className="font-mono text-1 text-ink-3">{k}</dt>
              <dd className="min-w-0 text-3 break-words text-ink">{v}</dd>
            </Fragment>
          ) : null,
        )}
      </dl>
      <Block label="body">{mail.body}</Block>
    </>
  );
}

/** A labelled box with Copy, since selecting all of a long scrolled box is hard on a phone. */
function CodeBlock({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-2 break-words text-ink-3 first-letter:uppercase">{label}</p>
        {copy && <CopyButton text={copy} label={`Copy ${label.split(" · ")[0]}`} className="-my-1.5 -mr-2 shrink-0" />}
      </div>
      <div className="mt-1 max-h-96 overflow-auto rounded-1">{children}</div>
    </div>
  );
}

/** Text in a box with its label; plain text gets Copy. */
export function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <CodeBlock label={label} {...(typeof children === "string" && children ? { copy: children } : {})}>
      <Pre>{children}</Pre>
    </CodeBlock>
  );
}

const Pre = ({ children }: { children: ReactNode }) => (
  <pre className="rounded-1 border border-rule bg-paper-sunk px-2.5 py-2 font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2">{children}</pre>
);

/** When a schedule call runs, in the words its row will use: "Every Monday at 09:00", "In 30 minutes". */
function scheduleWhen(a: Record<string, unknown>, zone: string): string {
  // A repeat wins over a start time given with it, as the tool reads it.
  if (a.every_minutes != null) return describeTiming({ kind: "every", minutes: Number(a.every_minutes) }, zone);
  if (a.cron != null) return describeTiming({ kind: "cron", expr: String(a.cron) }, zone);
  if (a.in_minutes != null) return `In ${count(Number(a.in_minutes), "minute")}`;
  const at = Date.parse(String(a.at));
  return Number.isFinite(at) ? describeTiming({ kind: "once", at }, zone) : String(a.at ?? "");
}

/** A schedule call: when it runs, then what it does; the title is the card's own. */
function ScheduleArgs({ a }: { a: Record<string, unknown> }) {
  const zone = useZone();
  return (
    <Block label={`${scheduleWhen(a, zone)} · ${continuesHere(a) ? "Continues this task" : "Runs as its own task"}`}>
      {[a.instruction, a.filter && `Filter: ${a.filter}`].filter(Boolean).map(String).join("\n\n") || "(no instruction)"}
    </Block>
  );
}

// Names shown on the line before "N more", which lists the rest.
const MAX_FILES = 3;

/** The job a call started: its state, Stop while it runs, and its output on demand. */
function JobRef({ job }: { job: NonNullable<ToolItem["job"]> }) {
  const [open, setOpen] = useState(false);
  const running = job.state === "running";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="press inline-flex w-fit items-center gap-1 rounded-1 underline-offset-2 hover:underline pointer-coarse:min-h-8"
        >
          <Chevron open={open} size={12} />
          job · {JOB_WORD[job.state]}
          {job.exitCode != null && !running && ` · exit ${job.exitCode}`}
          {job.ms != null && !running && ` · ${duration(job.ms)}`}
        </button>
        {running && <StopButton id={job.id} small />}
      </div>
      {open && <JobLogTail id={job.id} running={running} />}
    </div>
  );
}

/** The task a call sent to or read, and where a read started. */
function taskLink(item: ToolItem): { id: string; seq: number | null; verb: string } | null {
  const ref = String(item.args.task ?? "");
  if (item.tool === "message_task") return { id: taskRef(ref), seq: null, verb: "Sent to" };
  if (item.tool === "read_task") return { id: taskRef(ref), seq: typeof item.args.from === "number" ? item.args.from || null : taskSeq(ref), verb: "Read" };
  return null;
}

/** What a call left behind, under its line: the job it started, the child task, the files it changed. */
export function Refs({ item }: { item: ToolItem }) {
  const links = useFileLinks();
  // The file a write or edit names is already the line's link; only others it changed are listed.
  const own = toolView(item, links?.folder).path;
  const files = useMemo(() => (item.filesChanged ?? []).filter((f) => f !== own), [item.filesChanged, own]);
  const [allFiles, setAllFiles] = useState(false);
  const names = useMemo(() => shortNames(files), [files]);
  const tasks = useTasks();
  const child = item.child && tasks.data?.find((t) => t.id === item.child!.id);
  const watch = links && item.tool === "browser" && item.state === "running";
  const other = item.state === "ok" ? taskLink(item) : null;
  const otherTitle = other && (tasks.data?.find((t) => t.id === other.id)?.title || "Untitled");
  if (!item.job && !item.child && !files.length && !watch && !other) return null;
  return (
    <div className="flex flex-col gap-0.5 pb-1 pl-5 font-mono text-1 text-ink-3">
      {watch && (
        <button type="button" onClick={links.browser} className="w-fit underline-offset-2 hover:underline">
          Live view
        </button>
      )}
      {item.job && <JobRef job={item.job} />}
      {item.child && (
        <div className="flex min-w-0 items-center gap-x-3">
          <Link to={`/t/${item.child.id}`} className="min-w-0 truncate underline-offset-2 hover:underline">
            Child task · {child ? child.title || "Untitled" : item.child.id}
          </Link>
          {item.child.state === "running" && <StopButton id={item.child.id} task small />}
        </div>
      )}
      {item.child?.state === "running" && child?.step && (
        // What the child is doing now, from the task list that every task event refreshes.
        <span className="min-w-0 truncate text-ink-3">
          {toolView({ tool: child.step.tool, args: {}, state: "running" }).verb} {child.step.subject}
        </span>
      )}
      {other && (
        <Link to={`/t/${other.id}${other.seq === null ? "" : `#${other.seq}`}`} className="w-fit max-w-full min-w-0 truncate underline-offset-2 hover:underline">
          {other.verb} "{otherTitle}"{other.seq === null ? "" : ` from #${other.seq}`}
        </Link>
      )}
      {files.length > 0 && (
        // The toggle sits outside the truncated names, so a narrow screen never hides it.
        <div className="flex min-w-0 items-baseline gap-1.5">
          <p className={allFiles ? "min-w-0 break-words" : "min-w-0 truncate"}>
            {count(files.length, "file")} changed ·{" "}
            {(allFiles ? files : files.slice(0, MAX_FILES)).map((f, i) => (
              <span key={f}>
                {i > 0 && ", "}
                <FileLink path={f} className="underline-offset-2 hover:underline">
                  {names.get(f)}
                </FileLink>
              </span>
            ))}
          </p>
          {files.length > MAX_FILES && (
            <button type="button" aria-expanded={allFiles} onClick={() => setAllFiles(!allFiles)} className="shrink-0 underline-offset-2 hover:underline">
              {allFiles ? "Fewer" : `${files.length - MAX_FILES} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const DECIDER: Record<NonNullable<ToolItem["gate"]>["by"], string> = { read: "read", mode: "mode", rule: "rule", parser: "read-only list", connection: "connection", reviewer: "reviewer" };

/** Who let the call run or stopped it, for the collapsed line: you and when, else what passed it. */
function decider(t: ToolItem, zone: string): string | null {
  if (t.decidedAt) return `you ${hm(t.decidedAt, zone)}`;
  return t.gate && t.gate.by !== "read" && (t.gate.verdict === "run" || t.gate.verdict === "deny") ? DECIDER[t.gate.by] : null;
}
const VERDICT: Record<NonNullable<ToolItem["gate"]>["verdict"], string> = { run: "ran", ask: "asked", stage: "held", deny: "denied" };

/** Who decided whether the call ran, and why. */
export function GateNote({ gate }: { gate: NonNullable<ToolItem["gate"]> }) {
  return (
    <p className="mt-2 text-2 text-ink-3">
      <span className="font-mono text-1">
        {VERDICT[gate.verdict]} · {DECIDER[gate.by]}
      </span>{" "}
      · {gate.reason}
    </p>
  );
}

/** An edit's "+3 −1" with each side in its colour, or a measure in words. */
function StatText({ stat }: { stat: Stat }) {
  if (typeof stat === "string") return <span className="shrink-0 font-mono text-1 text-ink-3">{stat}</span>;
  return (
    <span className="shrink-0 font-mono text-1 tabular-nums">
      <span className="sr-only">{`${stat.added} lines added, ${stat.removed} removed`}</span>
      <span aria-hidden>
        <span className="text-ok">+{stat.added}</span> <span className="text-fail">−{stat.removed}</span>
      </span>
    </span>
  );
}

/** The line itself: the whole row opens the details, except the file it names, which opens the file. */
/** `childWaits`: the child task this call started waits on the user. */
function Head({ item, open, id, onToggle, childWaits }: { item: ToolItem; open: boolean; id: string; onToggle: () => void; childWaits: boolean }) {
  const links = useFileLinks();
  const v = toolView(item, links?.folder);
  const Icon = v.icon;
  const state = childWaits ? "waiting" : toolState(item);
  const now = useNow(state === "running");
  const zone = useZone();
  return (
    <div className="press relative -mx-1.5 flex min-h-[calc(var(--row)-8px)] w-[calc(100%+0.75rem)] items-center gap-2 rounded-1 px-1.5 text-2">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex shrink-0 items-center gap-2 text-left after:absolute after:inset-0 after:content-['']">
        <Chevron open={open} className="text-ink-3" />
        <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
        <span className="text-ink">{v.verb}</span>
      </button>
      {v.path ? (
        <FileLink path={v.path} title={v.path} className="relative z-[1] flex min-w-0 flex-1 font-mono text-ink-2 underline-offset-2 hover:underline">
          <MiddleTruncate text={v.subject} />
        </FileLink>
      ) : (
        <span className="min-w-0 flex-1 truncate font-mono text-ink-2">{v.subject}</span>
      )}
      {v.stat !== undefined && <StatText stat={v.stat} />}
      <Measure>
        <span
          title={item.startedAt ? `Started ${hm(item.startedAt, zone)}` : undefined}
          className={cn(state === "waiting" && "text-signal-ink", item.state === "staged" && "text-ink-2", (item.maybeRan || item.decision === "denied" || state === "failed") && "text-fail")}
        >
          {childWaits ? STATE_WORD.waiting : outcome(item, now)}
        </span>
      </Measure>
    </div>
  );
}

/** A read's output is the file's text, so it shows as code, numbered from where the read started. */
function Output({ item, live }: { item: ToolItem; live?: string }) {
  const text = item.output ?? live;
  // A write or edit that worked only says so; the line already does.
  if (!text || ((item.tool === "write" || item.tool === "edit") && item.state === "ok")) return null;
  if (item.tool === "read" && item.state === "ok" && typeof item.args.path === "string")
    return (
      <CodeBlock label="contents" copy={text}>
        <Code name={item.args.path} text={text} />
      </CodeBlock>
    );
  return <Block label="output">{text}</Block>;
}

export function ToolLine({ item, live, bare = false }: { item: ToolItem; live?: string; bare?: boolean }) {
  const childWaits = useChildWaits(item);
  const [open, setOpen] = useState(false);
  // Mounted from the first open on, so closing still animates.
  const [shown, setShown] = useState(false);
  const id = useId();
  const who = decider(item, useZone());
  const line = (
    <div>
      <Head item={item} open={open} id={id} onToggle={() => (setOpen(!open), setShown(true))} childWaits={childWaits} />
      <Refs item={item} />
      {childWaits && <ChildAsks childId={item.child!.id} />}
      {item.state === "running" && live && !open && (
        <pre className="mt-1 mb-1 max-h-28 overflow-hidden font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-3">{live.split("\n").slice(-6).join("\n")}</pre>
      )}
      <Disclosure open={open} id={id}>
        {/* Code mounts only once opened, so a long log never highlights what nobody looks at. */}
        {shown && (
          <div className="pb-2">
            <ToolArgs item={item} />
            {item.maybeRan && <p className="mt-2 text-2 text-fail">Cortex restarted mid-run; this may not have finished.</p>}
            <Output item={item} {...(live ? { live } : {})} />
            {item.gate && <GateNote gate={item.gate} />}
            {(who || elapsed(item) !== null) && (
              <p className="mt-2 font-mono text-1 text-ink-3 tabular-nums">{[who && `decided by ${who}`, elapsed(item) !== null && `took ${duration(elapsed(item)!)}`].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        )}
      </Disclosure>
    </div>
  );
  return bare ? (
    line
  ) : (
    <Entry state={childWaits ? "waiting" : toolState(item)} className="[&>div:last-child]:pb-1">
      {line}
    </Entry>
  );
}
