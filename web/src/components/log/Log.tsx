// A task's log: its turns down one column, each ending with the files it wrote, and the live line while a run goes.
import { useLocation } from "react-router";
import type { TaskView } from "@cortex/shared";
import { duration } from "../../lib/format.ts";
import { useNow } from "../../lib/hooks.ts";
import { linkedItem } from "../../lib/threadScroll.ts";
import { dayBreak, useZone } from "../../lib/time.ts";
import { DayDivider, Entry, EntrySeq, Measure, TurnStart, TurnTime } from "../Entry.tsx";
import { Markdown } from "../Markdown.tsx";
import { Outputs } from "../Outputs.tsx";
import { rows, turns, type RowOptions } from "./rows.tsx";

function Retrying({ error, at }: { error: string; at: number }) {
  const left = Math.ceil((at - useNow(true)) / 1000) * 1000;
  return (
    <div className="text-2 wrap-anywhere text-ink-2">
      <p className="tabular-nums">Trying again{left > 0 && ` in ${duration(left)}`}</p>
      <p className="text-ink-3">{error}</p>
    </div>
  );
}

export function Log({ view, ...o }: { view: TaskView } & Omit<RowOptions, "linked">) {
  const zone = useZone();
  const now = Date.now();
  const toolRunning = !o.zen && view.items.some((i) => i.kind === "tool" && i.state === "running");
  const list = rows(view, { ...o, linked: linkedItem(view.items, useLocation().hash) });
  if (view.run && view.status === "running" && !toolRunning)
    list.push({
      key: "live",
      node: (
        <Entry state="running">
          {view.live?.text ? (
            <Markdown text={view.live.text} streaming />
          ) : view.live?.retrying ? (
            <Retrying {...view.live.retrying} />
          ) : (
            <p className="text-2 text-ink-2">
              {view.live?.thinking ? "Thinking" : "Running"} <Measure>{view.run.model}</Measure>
            </p>
          )}
        </Entry>
      ),
    });
  let lastAt: number | undefined;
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
    const divider = at === undefined ? null : dayBreak(at, lastAt, zone, now);
    lastAt = at ?? lastAt;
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
