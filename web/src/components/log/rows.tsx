// A task's items as rows: finished calls fold into one line, children that end together read as one entry, and rows group into turns.
import type { ReactNode } from "react";
import { startsTurn, type TaskItem, type TaskView, type ToolItem } from "@cortex/shared";
import { messageNames } from "../../lib/messages.ts";
import { Entry } from "../Entry.tsx";
import { ChildGroup } from "../ChildGroup.tsx";
import { ApprovalItem } from "../Slip.tsx";
import { Steps, type Step } from "../Steps.tsx";
import { ToolLine, settledTool } from "../ToolLine.tsx";
import { WaitingList } from "../WaitingList.tsx";
import { LogItem, ResumeEntry, type Retry } from "./LogItem.tsx";
import { ChildNotices, type Notice } from "./Notices.tsx";

/**
 * `input`: the row starts a turn (see startsTurn). `seq`: the message the row shows, for links to it; a call's line carries its own id (`data-call`).
 * `at`: when an input or a reply was written.
 */
type Row = { key: string; node: ReactNode; input?: boolean; seq?: number; at?: number; reply?: boolean };

/** A call, or a step with reasoning and no text: what a finished turn folds into one "steps" line. */
const isStep = (i: TaskItem): i is Step => i.kind === "tool" || (i.kind === "assistant" && !i.text.trim());

export type RowOptions = {
  onRetry?: Retry;
  /** Goes on from where the last run ended. */
  onResume?: () => Promise<void>;
  /** The task's folder, where the files attached to its messages are. */
  folder?: string;
  /** Only messages, replies and what waits on the user. */
  zen?: boolean;
  /** The item a link points at; the fold that holds it opens. */
  linked?: TaskItem;
  onLoaded?: () => void;
};

/** Finished calls fold into one line; what runs or waits on the user shows, and queued calls are counted in one line. */
export function rows(view: TaskView, { onRetry, onResume, folder, zen, linked, onLoaded }: RowOptions): Row[] {
  const out: Row[] = [];
  const items = view.items;
  const names = messageNames(items);
  // The last step of a run that ended without a reply.
  const last = items.at(-1);
  const silent = !view.run && last?.kind === "assistant" && isStep(last) ? last : null;
  // Replies whose reasoning is shown in the steps before them.
  const folded = new Set<number>();
  for (let i = 0; i < items.length; ) {
    const item = items[i]!;
    // A finished stretch of calls and reasoning folds into one line.
    if (!zen && isStep(item)) {
      let j = i;
      while (j < items.length && isStep(items[j]!)) j++;
      // A run that ended on reasoning alone keeps it visible, with Resume.
      if (items[j - 1] === silent) j--;
      // Up to a call that is not settled, such as one waiting for approval, which stays in view.
      const open = items.slice(i, j).findIndex((x) => x.kind === "tool" && !settledTool(x));
      const run = items.slice(i, open < 0 ? j : i + open) as Step[];
      const calls = run.filter((x): x is ToolItem => x.kind === "tool");
      if (calls.length && run.length > 1) {
        j = i + run.length;
        // The reply after the steps keeps its text; its reasoning joins them, so the turn shows one fold.
        const reply = items[j];
        if (reply?.kind === "assistant" && reply.text.trim() && reply.thinking?.trim()) {
          run.push({ ...reply, text: "" });
          folded.add(reply.seq);
        }
        out.push({ key: `steps:${run[0]!.kind === "tool" ? run[0]!.callId : run[0]!.seq}`, node: <Steps items={run} linked={run.some((x) => x === linked)} /> });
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
      const noReply = item === silent;
      // The turn's last word, after the run ends: narration between steps gets no Copy, so it takes no room.
      const next = items.slice(i + 1).find((x) => x.kind === "user" || x.kind === "tool" || (x.kind === "assistant" && x.text.trim()));
      const final = item.kind === "assistant" && next?.kind !== "tool" && next?.kind !== "assistant" && !(view.run && !next);
      i++;
      if (zen && ((item.kind === "assistant" && !item.text.trim() && !noReply) || item.kind === "context")) continue;
      out.push({
        key: `${item.kind}:${item.seq}`,
        input: startsTurn(item),
        seq: item.seq,
        at: item.kind === "user" || item.kind === "assistant" || (item.kind === "notice" && startsTurn(item)) ? item.at : undefined,
        reply: item.kind === "assistant" && !!item.text.trim(),
        node: <LogItem item={item} onRetry={onRetry} noReply={noReply} final={final} hideReasoning={zen || folded.has(item.seq)} folder={folder} onLoaded={onLoaded} />,
      });
      continue;
    }
    // Up to the next finished call, which may start a fold; children stay together.
    let j = i + 1;
    for (let next = items[j]; next?.kind === "tool" && (next.child || !settledTool(next)); next = items[j]) j++;
    const all = items.slice(i, j) as ToolItem[];
    const group = all.filter((t) => (zen ? t.state === "waiting" : t.state !== "queued" || !view.run));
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
      out.push({ key: t.callId, node: t.actionId && t.state !== "staged" ? <ApprovalItem item={t} live={live} names={names} /> : <ToolLine item={t} live={live} /> });
      k++;
    }
    i = j;
  }
  const queued = view.run && !zen ? items.filter((t) => t.kind === "tool" && t.state === "queued").length : 0;
  if (queued)
    out.push({
      key: "queued",
      node: (
        <Entry state="done" gap="xs">
          <p className="text-2 text-ink-3">{queued} more queued</p>
        </Entry>
      ),
    });
  if (onResume && (view.unfinished || silent)) out.push({ key: "resume", node: <ResumeEntry onResume={onResume} /> });
  // Every call still held is from since the user last wrote, as a message expires the rest, so they make one list.
  const held = view.items.filter((t): t is ToolItem => t.kind === "tool" && t.state === "staged" && !t.decision && !!t.actionId);
  if (held.length) out.push({ key: `held:${held[0]!.callId}`, node: <WaitingList items={held} names={names} /> });
  return out;
}

/** A turn is an input (see startsTurn) and everything up to the next one; a log that opens without one starts with a turn of its own. */
export function turns(list: Row[]): Row[][] {
  const out: Row[][] = [];
  for (const row of list) {
    if (row.input || !out.length) out.push([]);
    out.at(-1)!.push(row);
  }
  return out;
}
