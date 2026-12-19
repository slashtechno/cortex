// Child tasks started in one step, as one block headed by how many are at work, done or waiting for the user.
import type { State, ToolItem } from "@cortex/shared";
import { count, STATE_WORD } from "@cortex/shared";
import { useNeeds } from "../lib/ownership.ts";
import { Entry } from "./Entry.tsx";
import { ToolLine, toolState } from "./ToolLine.tsx";

export function ChildGroup({ items }: { items: ToolItem[] }) {
  const needs = useNeeds();
  const waiting = new Set((needs.data?.tasks ?? []).map((w) => w.taskId));
  const stateOf = (t: ToolItem): State => (t.child && t.child.state === "running" && waiting.has(t.child.id) ? "waiting" : toolState(t));
  const states = items.map(stateOf);
  const tally = (s: State) => states.filter((x) => x === s).length;
  const parts = (["waiting", "running", "failed", "done"] as const).filter((s) => tally(s)).map((s) => `${tally(s)} ${STATE_WORD[s].toLowerCase()}`);
  const state: State = tally("waiting") ? "waiting" : tally("running") ? "running" : tally("failed") ? "failed" : "done";
  return (
    <Entry state={state} className="[&>div:last-child]:pb-1">
      <p className="pb-1 text-2 text-ink-2">
        {count(new Set(items.map((t) => t.child?.id)).size, "child task")} · {parts.join(", ")}
      </p>
      <div className="grid gap-0.5 border-l border-rule pl-3">
        {items.map((t) => (
          <ToolLine key={t.callId} item={t} bare />
        ))}
      </div>
    </Entry>
  );
}
