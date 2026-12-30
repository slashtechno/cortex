// A state is always shown by rail, glyph and color, with its word for screen readers.
import { CircleCheck, CirclePause, CircleX, LoaderCircle, Circle, type LucideIcon } from "lucide-react";
import { STATE_WORD, type State } from "@cortex/shared";
import { cn } from "../lib/cn.ts";

export type { State };

const STATES: Record<State, { icon: LucideIcon; color: string; mark?: string }> = {
  running: { icon: LoaderCircle, color: "text-ink", mark: "bg-ink" },
  waiting: { icon: CirclePause, color: "text-signal-ink", mark: "bg-signal" },
  failed: { icon: CircleX, color: "text-fail", mark: "bg-fail" },
  done: { icon: CircleCheck, color: "text-ok" },
  idle: { icon: Circle, color: "text-ink-3" },
};

/** The colour of the 2px mark over the rail; a settled state has none. */
export const markClass = (s: State) => STATES[s].mark;

export function StatusGlyph({ state, className }: { state: State; className?: string }) {
  const { icon: Icon, color } = STATES[state];
  const word = STATE_WORD[state];
  return (
    <span className={cn("relative inline-flex", color, className)}>
      <Icon size={16} strokeWidth={1.75} aria-hidden className={state === "running" ? "motion-safe:animate-spin [animation-duration:1.6s]" : undefined} />
      <span className="sr-only">{word}</span>
    </span>
  );
}

/** Beside a task with a result or a failure the user has not seen. */
export function UnseenDot() {
  return (
    <span className="size-2 shrink-0 rounded-full bg-signal">
      <span className="sr-only">New</span>
    </span>
  );
}
