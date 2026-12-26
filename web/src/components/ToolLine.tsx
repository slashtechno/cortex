// One tool call as one mono line; the chevron opens its arguments and output.
import { useId, useState } from "react";
import { STATE_WORD, type ToolItem } from "@cortex/shared";
import { cn } from "../lib/cn.ts";
import { duration, elapsed } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import { useConnections, useNeeds } from "../lib/ownership.ts";
import { useFileLinks } from "../lib/panel.ts";
import { hm, useZone } from "../lib/time.ts";
import { toolView, type Stat } from "../lib/toolView.ts";
import { ChildAsks } from "./ChildAsks.tsx";
import { Code } from "./code/Code.tsx";
import { Entry, Measure } from "./Entry.tsx";
import { FileLink } from "./FileLink.tsx";
import { Chevron, Disclosure } from "./Fold.tsx";
import { Block, CodeBlock } from "./log/CodeBlock.tsx";
import { Refs } from "./log/Refs.tsx";
import { ToolArgs } from "./log/ToolArgs.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";
import type { State } from "./Status.tsx";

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

/** A row that opens on a tap anywhere: its chevron hangs in the margin as FoldButton's does, and its wash runs a little past the text. */
export const foldRow = "-ml-3.5 flex min-h-[calc(var(--row)-8px)] w-[calc(100%+1.25rem)] items-center gap-2 rounded-1 pr-1.5 text-2";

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

const DECIDER: Record<NonNullable<ToolItem["gate"]>["by"], string> = { read: "read", mode: "mode", rule: "rule", parser: "read-only list", connection: "connection", reviewer: "reviewer" };

/** Who let the call run or stopped it, for the collapsed line: you and when, else what passed it. */
function decider(t: ToolItem, zone: string): string | null {
  if (t.decidedAt) return `you ${hm(t.decidedAt, zone)}`;
  return t.gate && t.gate.by !== "read" && (t.gate.verdict === "run" || t.gate.verdict === "deny") ? DECIDER[t.gate.by] : null;
}
const VERDICT: Record<NonNullable<ToolItem["gate"]>["verdict"], string> = { run: "ran", ask: "asked", stage: "held", deny: "denied" };

/** Who decided whether the call ran, and why. */
function GateNote({ gate }: { gate: NonNullable<ToolItem["gate"]> }) {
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

/** The line itself: the whole row opens the details, except the file it names, which opens the file. `childWaits`: the child task this call started waits on the user. */
function Head({ item, open, id, onToggle, childWaits }: { item: ToolItem; open: boolean; id: string; onToggle: () => void; childWaits: boolean }) {
  const links = useFileLinks();
  const v = toolView(item, { folder: links?.folder, connections: useConnections().data });
  const Icon = v.icon;
  const state = childWaits ? "waiting" : toolState(item);
  const now = useNow(state === "running");
  const zone = useZone();
  const said = childWaits ? STATE_WORD.waiting : outcome(item, now);
  return (
    <div className={cn(foldRow, "press relative")}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex shrink-0 items-center gap-2 text-left after:absolute after:inset-0 after:rounded-1 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink"
      >
        <Chevron open={open} size={12} className="-mr-1.5 text-ink-3" />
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
      {said && (
        <Measure>
          {v.stat !== undefined && "· "}
          <span
            title={item.startedAt ? `Started ${hm(item.startedAt, zone)}` : undefined}
            className={cn(state === "waiting" && "text-signal-ink", item.state === "staged" && "text-ink-2", (item.maybeRan || item.decision === "denied" || state === "failed") && "text-fail")}
          >
            {said}
          </span>
        </Measure>
      )}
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
    <div data-call={item.callId}>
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
            <Output item={item} live={live} />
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
    <Entry state={childWaits ? "waiting" : toolState(item)} gap="xs">
      {line}
    </Entry>
  );
}
