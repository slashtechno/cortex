// One line of the log: a mono label in the margin, content in the column, state on the rail.
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { railClass, type State } from "./Status.tsx";

/** True around the first entry of a turn's reply, which carries the turn's label. */
export const TurnStart = createContext(false);
const TURN_LABEL = "cortex";
/** The log seq of the message or reply an entry shows, which a /t/<id>#<seq> link scrolls to. */
export const EntrySeq = createContext<number | undefined>(undefined);

/** `rail: false` drops the rail and its indent, for the user's own message. */
export function Entry({ label, state = "idle", rail = true, children, className }: { label?: ReactNode; state?: State; rail?: boolean; children: ReactNode; className?: string }) {
  const starts = useContext(TurnStart) && label === undefined;
  const seq = useContext(EntrySeq);
  return (
    <div data-seq={seq} className={cn("entry grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]", className)}>
      <div className="pt-[3px] pr-3 text-right font-mono text-1 text-ink-3 max-md:invisible">{starts ? TURN_LABEL : label}</div>
      <div className={cn("relative pb-5", rail && "pl-4", rail && railClass(state))}>
        {state === "running" && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-[2px] w-[2px] overflow-hidden">
            <span className="run-mark block h-1/4 w-full bg-signal" />
          </span>
        )}
        {starts && <p className="pb-1 font-mono text-1 text-ink-3 md:hidden">{TURN_LABEL}</p>}
        {children}
      </div>
    </div>
  );
}

/** A right-aligned mono measurement such as a time or a token count. */
export const Measure = ({ children }: { children: ReactNode }) => <span className="font-mono text-1 text-ink-3 tabular-nums">{children}</span>;
