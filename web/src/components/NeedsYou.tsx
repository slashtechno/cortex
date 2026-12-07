// "Needs you": every call waiting for a decision or staged for Apply, across tasks, and runs that failed. Resolved rows drain away.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCheck, X } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { FailedRun, NeedsYou as Needs, PendingSummary, ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { mailCall } from "../lib/mailCall.ts";
import { Confirm } from "./Confirm.tsx";
import { Button } from "./Form.tsx";
import { ApprovalItem, DRAIN_MS, HOLD_MS } from "./Slip.tsx";
import { StagedItem } from "./StagedItem.tsx";
import { SectionTitle } from "./Page.tsx";
import { StatusGlyph } from "./Status.tsx";
import { projectLabel, useProjects, useTasks } from "../lib/ownership.ts";

/** The project a task is in, by its shown name; null while the lists load. */
type ProjectOf = (taskId: string) => string | null;

/** Where a row comes from: its task and project, as the link that opens the task. */
function Origin({ taskId, title, project, at, className }: { taskId: string; title: string; project: string | null; at: number; className?: string }) {
  return (
    <p className={cn("flex min-w-0 items-baseline gap-1.5 font-mono text-1 text-ink-3", className)}>
      <Link to={`/t/${taskId}`} className="group flex min-w-0 items-baseline gap-1.5 hover:text-ink-2">
        <span className="shrink-0">from</span>
        <span className="truncate text-ink-2 underline decoration-rule-strong underline-offset-2 group-hover:text-ink group-hover:decoration-ink-3">{title || "Untitled"}</span>
        {project && <span className="max-w-[40%] shrink-0 truncate">· {project}</span>}
        <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden className="shrink-0 self-center" />
      </Link>
      <span className="shrink-0">· {ago(at)}</span>
    </p>
  );
}

/** A pending action as the tool item the slips render; `settled` once it left the list. */
export function asToolItem(a: PendingSummary, settled = false): ToolItem {
  return {
    kind: "tool",
    seq: 0,
    callId: a.actionId,
    tool: a.tool,
    args: a.args,
    state: settled ? "ok" : a.waits === "ask" ? "waiting" : "staged",
    actionId: a.actionId,
    gate: { verdict: a.waits, by: "mode", reason: a.reason },
    ...(settled && a.waits === "stage" ? { decision: "approved" as const } : {}),
  };
}

/** Rows that left the server's list stay for the slip's hold and drain, then collapse. */
function useLeaving(actions: PendingSummary[]) {
  const [gone, setGone] = useState<Map<string, PendingSummary>>(new Map());
  const last = useRef<PendingSummary[]>([]);
  useEffect(() => {
    const now = new Set(actions.map((a) => a.actionId));
    const left = last.current.filter((a) => !now.has(a.actionId));
    last.current = actions;
    if (!left.length) return;
    setGone((g) => new Map([...g, ...left.map((a) => [a.actionId, a] as const)]));
    const t = setTimeout(() => setGone((g) => new Map([...g].filter(([id]) => !left.some((a) => a.actionId === id)))), HOLD_MS + DRAIN_MS);
    return () => clearTimeout(t);
  }, [actions]);
  return gone;
}

function Row({ a, leaving, project }: { a: PendingSummary; leaving: boolean; project: string | null }) {
  const [collapse, setCollapse] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setCollapse(true), HOLD_MS);
    return () => clearTimeout(t);
  }, [leaving]);
  const item = asToolItem(a, leaving);
  return (
    <div className={cn("grid transition-[grid-template-rows,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)]", collapse ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]")}>
      {/* The slip overhangs its column by 4px; the clip leaves room for it. */}
      <div className="-mr-1 min-h-0 overflow-hidden pr-1">
        <Origin taskId={a.taskId} title={a.taskTitle} project={project} at={a.createdAt} className="mb-1.5 pl-[calc(var(--margin)+1rem)]" />
        {a.waits === "ask" ? <ApprovalItem item={item} taskId={a.taskId} /> : <StagedItem item={item} />}
      </div>
    </div>
  );
}

function Failed({ f, project }: { f: FailedRun; project: string | null }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="pt-[3px] pr-3 text-right font-mono text-1 text-ink-3 max-md:invisible">failed</div>
      <div className="border-l-2 border-fail pb-4 pl-4">
        <Origin taskId={f.taskId} title={f.taskTitle} project={project} at={f.at} />
        <p className="mt-1 flex items-start gap-2 text-3 break-words text-fail">
          <StatusGlyph state="failed" className="mt-0.5 shrink-0" /> <span className="min-w-0">{f.error}</span>
        </p>
      </div>
    </div>
  );
}

/** "bash × 3 · mcp__mail__send": what a batch holds, by tool. */
const tally = (list: PendingSummary[]) =>
  Object.entries(Object.groupBy(list, (a) => a.tool))
    .map(([tool, of]) => (of && of.length > 1 ? `${tool} × ${of.length}` : tool))
    .join(" · ");

/** Apply all and Discard all for the staged calls in view; asked calls each keep their own decision. */
function BulkStaged({ staged, onBulk }: { staged: PendingSummary[]; onBulk: typeof api.decideAllStaged }) {
  // The ids shown when Apply all was tapped: a call staged while the dialog is open is not applied unseen.
  const [confirming, setConfirming] = useState<PendingSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  // A confirmed batch runs one call at a time; the bar waits until its rows have left.
  const [applied, setApplied] = useState<string[]>([]);
  const applying = staged.some((a) => applied.includes(a.actionId));
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const ids = (list: PendingSummary[]) => list.map((a) => a.actionId);
  const emails = (confirming ?? []).filter((a) => mailCall(a)?.verb === "send").length;

  async function discard() {
    setBusy(true);
    setError(null);
    try {
      await onBulk(ids(staged), "discard");
      await qc.invalidateQueries({ queryKey: ["needs"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 pl-[calc(var(--margin)+1rem)]">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-40 text-2 text-ink-3">{staged.length} staged</p>
        <Button variant="quiet" onClick={discard} disabled={busy || applying}>
          <X size={14} strokeWidth={1.75} aria-hidden />
          {busy ? "Discarding" : "Discard all"}
        </Button>
        <Button variant="outline" onClick={() => setConfirming(staged)} disabled={busy || applying}>
          <CheckCheck size={14} strokeWidth={1.75} aria-hidden />
          {applying ? "Applying" : "Apply all"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      <Confirm
        open={!!confirming}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Apply ${confirming?.length ?? 0} staged actions?`}
        path={tally(confirming ?? [])}
        detail={`Each runs now, oldest first.${emails ? ` ${emails === 1 ? "1 email is" : `${emails} emails are`} sent as shown.` : ""}`}
        action={`Apply ${confirming?.length ?? 0}`}
        tone="primary"
        onConfirm={async () => {
          if (!confirming) return;
          await onBulk(ids(confirming), "apply");
          setApplied(ids(confirming));
          setConfirming(null);
          await qc.invalidateQueries({ queryKey: ["needs"] });
        }}
      />
    </div>
  );
}

export function NeedsYouList({ data, projectOf = () => null, onBulk = api.decideAllStaged }: { data: Needs; projectOf?: ProjectOf; onBulk?: typeof api.decideAllStaged }) {
  const gone = useLeaving(data.actions);
  const staged = data.actions.filter((a) => a.waits === "stage");
  const rows = [...data.actions.map((a) => ({ a, leaving: false })), ...[...gone.values()].map((a) => ({ a, leaving: true }))].sort((x, y) => x.a.createdAt - y.a.createdAt);
  if (!rows.length && !data.failed.length) return null;
  const count = data.actions.length + data.failed.length;
  return (
    <section aria-label="Needs you, across all tasks" className="mb-6">
      <SectionTitle>needs you, across all tasks{count ? ` · ${count}` : ""}</SectionTitle>
      {staged.length > 1 && <BulkStaged staged={staged} onBulk={onBulk} />}
      {rows.map(({ a, leaving }) => (
        <Row key={a.actionId} a={a} leaving={leaving} project={projectOf(a.taskId)} />
      ))}
      {data.failed.map((f) => (
        <Failed key={f.runId} f={f} project={projectOf(f.taskId)} />
      ))}
    </section>
  );
}

export function NeedsYou() {
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  const tasks = useTasks();
  const projects = useProjects();
  const projectOf: ProjectOf = (taskId) => {
    const p = projects.data?.find((x) => x.id === tasks.data?.find((t) => t.id === taskId)?.projectId);
    return p ? projectLabel(p) : null;
  };
  if (needs.error)
    return (
      <p role="alert" className="mb-6 text-2 text-fail">
        {needs.error.message}
      </p>
    );
  return needs.data ? <NeedsYouList data={needs.data} projectOf={projectOf} /> : null;
}
