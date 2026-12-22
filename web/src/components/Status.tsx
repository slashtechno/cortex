// A state is always shown four ways: rail, glyph, word and color.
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

export function StatusGlyph({ state, withWord = false, className }: { state: State; withWord?: boolean; className?: string }) {
  const { icon: Icon, color } = STATES[state];
  const word = STATE_WORD[state];
  return (
    <span className={cn("relative inline-flex items-center gap-1.5", color, className)}>
      <Icon size={16} strokeWidth={1.75} aria-hidden className={state === "running" ? "motion-safe:animate-spin [animation-duration:1.6s]" : undefined} />
      {withWord ? <span className="text-2">{word}</span> : <span className="sr-only">{word}</span>}
    </span>
  );
}
