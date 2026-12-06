// "Needs you": every call waiting for a decision or staged for Apply, across tasks, and runs that failed. Resolved rows drain away.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import type { FailedRun, NeedsYou as Needs, PendingSummary, ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { ApprovalItem } from "./Slip.tsx";
import { StagedItem } from "./StagedItem.tsx";
import { SectionTitle } from "./Page.tsx";
import { StatusGlyph } from "./Status.tsx";

const HOLD_MS = 600;
const DRAIN_MS = 200;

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

function Row({ a, leaving }: { a: PendingSummary; leaving: boolean }) {
  const [collapse, setCollapse] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setCollapse(true), HOLD_MS);
    return () => clearTimeout(t);
  }, [leaving]);
  const item = asToolItem(a, leaving);
  return (
    <div className={cn("grid transition-[grid-template-rows,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)]", collapse ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]")}>
      <div className="min-h-0 overflow-hidden">
        <Link to={`/t/${a.taskId}`} className="-mt-1 mb-1 block truncate pl-[calc(var(--margin)+1rem)] font-mono text-1 text-ink-3 hover:text-ink-2 max-md:pl-4">
          {a.taskKind === "updates" ? "Scheduled run" : a.taskTitle || "Untitled"} · {ago(a.createdAt)}
        </Link>
        {a.waits === "ask" ? <ApprovalItem item={item} /> : <StagedItem item={item} />}
      </div>
    </div>
  );
}

function Failed({ f }: { f: FailedRun }) {
  return (
    <div className="grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
      <div className="pt-[3px] pr-3 text-right font-mono text-1 text-ink-3 max-md:invisible">failed</div>
      <div className="border-l-2 border-fail pb-4 pl-4">
        <Link to={`/t/${f.taskId}`} className="flex items-baseline gap-2 text-3 font-medium text-ink hover:underline">
          <StatusGlyph state="failed" /> <span className="truncate">{f.taskTitle || "Untitled"}</span>
        </Link>
        <p className="mt-0.5 text-2 break-words text-ink-2">{f.error}</p>
        <p className="font-mono text-1 text-ink-3">{ago(f.at)}</p>
      </div>
    </div>
  );
}

export function NeedsYouList({ data }: { data: Needs }) {
  const gone = useLeaving(data.actions);
  const rows = [...data.actions.map((a) => ({ a, leaving: false })), ...[...gone.values()].map((a) => ({ a, leaving: true }))].sort((x, y) => x.a.createdAt - y.a.createdAt);
  if (!rows.length && !data.failed.length) return null;
  const count = data.actions.length + data.failed.length;
  return (
    <section aria-label="Needs you" className="mb-6">
      <SectionTitle>needs you{count ? ` · ${count}` : ""}</SectionTitle>
      {rows.map(({ a, leaving }) => (
        <Row key={a.actionId} a={a} leaving={leaving} />
      ))}
      {data.failed.map((f) => (
        <Failed key={f.runId} f={f} />
      ))}
    </section>
  );
}

export function NeedsYou() {
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  if (needs.error)
    return (
      <p role="alert" className="mb-6 text-2 text-fail">
        {needs.error.message}
      </p>
    );
  return needs.data ? <NeedsYouList data={needs.data} /> : null;
}
