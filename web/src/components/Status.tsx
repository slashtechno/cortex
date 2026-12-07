// A state is always shown four ways: rail, glyph, word and color.
import { CircleCheck, CircleDashed, CirclePause, CircleX, LoaderCircle, Circle, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";

export type State = "running" | "waiting" | "failed" | "done" | "staged" | "idle";

const STATES: Record<State, { icon: LucideIcon; word: string; color: string; rail: string }> = {
  running: { icon: LoaderCircle, word: "Running", color: "text-ink", rail: "border-l-2 border-ink" },
  waiting: { icon: CirclePause, word: "Waiting for you", color: "text-signal-ink", rail: "border-l-2 border-signal" },
  failed: { icon: CircleX, word: "Failed", color: "text-fail", rail: "border-l-2 border-fail" },
  done: { icon: CircleCheck, word: "Done", color: "text-ok", rail: "border-l border-rule-strong" },
  staged: { icon: CircleDashed, word: "Staged", color: "text-ink-2", rail: "border-l-2 border-dashed border-rule-strong" },
  idle: { icon: Circle, word: "Idle", color: "text-ink-3", rail: "border-l border-rule" },
};

export const railClass = (s: State) => STATES[s].rail;

export function StatusGlyph({ state, withWord = false, className }: { state: State; withWord?: boolean; className?: string }) {
  const { icon: Icon, word, color } = STATES[state];
  return (
    <span className={cn("inline-flex items-center gap-1.5", color, className)}>
      <Icon size={16} strokeWidth={1.75} aria-hidden className={state === "running" ? "motion-safe:animate-spin [animation-duration:1.6s]" : undefined} />
      {withWord ? <span className="text-2">{word}</span> : <span className="sr-only">{word}</span>}
    </span>
  );
}

/** Maps a run status from the API to a display state. */
export const stateOf = (status: string): State =>
  status === "running" || status === "queued" ? "running" : status === "parked" ? "waiting" : status === "error" ? "failed" : status === "done" ? "done" : "idle";
